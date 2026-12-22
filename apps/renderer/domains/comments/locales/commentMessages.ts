import { registerMessageCatalogs, unregisterMessageCatalogOwner, useLocalization } from '@/app/localization';

const zh = {
  'comments.author.me': '我',
  'comments.author.externalFallback': 'Linnya CLI',
  'comments.anchor.changed': '原文已改动',
  'comments.anchor.deleted': '内容已删除',
  'comments.action.resolve': '标为已解决',
  'comments.action.reopen': '重新打开',
  'comments.action.more': '更多操作',
  'comments.action.edit': '修改',
  'comments.action.delete': '删除',
  'comments.action.send': '发送',
  'comments.action.sending': '发送中…',
  'comments.action.save': '保存',
  'comments.action.saving': '保存中…',
  'comments.action.cancel': '取消',
  'comments.action.close': '关闭',
  'comments.action.openConversation': '打开对话',
  'comments.composer.newPlaceholder': '写评论',
  'comments.composer.replyPlaceholder': '回复评论',
  'comments.composer.editPlaceholder': '修改评论',
  'comments.composer.newAriaLabel': '评论内容',
  'comments.composer.replyAriaLabel': '回复内容',
  'comments.composer.editAriaLabel': '修改评论内容',
  'comments.summary.replyOne': '1 条回复 · {author} {time}',
  'comments.summary.replies': '{count} 条回复 · {author} {time}',
  'comments.group.moreCount': '还有 {count} 条',
  'comments.group.ariaLabel': '此处共有 {count} 条评论',
  'comments.list.title': '评论',
  'comments.list.tabsAriaLabel': '评论状态筛选',
  'comments.list.tabUnresolved': '未解决',
  'comments.list.tabResolved': '已解决',
  'comments.list.emptyUnresolved': '暂无未解决的评论。',
  'comments.list.emptyResolved': '暂无已解决的评论。',
  'comments.list.resolveAgentRepliedOne': '把 Agent 已回复的 1 条标为已解决',
  'comments.list.resolveAgentReplied': '把 Agent 已回复的 {count} 条标为已解决',
  'comments.list.resolvingAgentReplied': '正在标记…',
  'comments.error.document_not_found': '文档不存在或已删除。',
  'comments.error.comments_unavailable': '当前文档暂不支持评论，请检查对应插件是否启用。',
  'comments.error.comment_not_found': '该评论不存在或已删除。',
  'comments.error.comment_exists': '该评论已存在，请勿重复提交。',
  'comments.error.part_not_found': '评论指向的内容已不存在。',
  'comments.error.quote_not_found': '评论指向的原文已改动，无法定位。',
  'comments.error.not_allowed': '当前身份无权执行此操作。',
  'comments.error.comment_failed': '提交失败，请重试。',
} as const;

const en: Record<keyof typeof zh, string> = {
  'comments.author.me': 'Me',
  'comments.author.externalFallback': 'Linnya CLI',
  'comments.anchor.changed': 'Original text changed',
  'comments.anchor.deleted': 'Content deleted',
  'comments.action.resolve': 'Mark as resolved',
  'comments.action.reopen': 'Reopen',
  'comments.action.more': 'More actions',
  'comments.action.edit': 'Edit',
  'comments.action.delete': 'Delete',
  'comments.action.send': 'Send',
  'comments.action.sending': 'Sending…',
  'comments.action.save': 'Save',
  'comments.action.saving': 'Saving…',
  'comments.action.cancel': 'Cancel',
  'comments.action.close': 'Close',
  'comments.action.openConversation': 'Open conversation',
  'comments.composer.newPlaceholder': 'Add a comment',
  'comments.composer.replyPlaceholder': 'Reply to comment',
  'comments.composer.editPlaceholder': 'Edit comment',
  'comments.composer.newAriaLabel': 'Comment text',
  'comments.composer.replyAriaLabel': 'Reply text',
  'comments.composer.editAriaLabel': 'Edit comment text',
  'comments.summary.replyOne': '1 reply · {author} {time}',
  'comments.summary.replies': '{count} replies · {author} {time}',
  'comments.group.moreCount': '{count} more',
  'comments.group.ariaLabel': '{count} comments at this location',
  'comments.list.title': 'Comments',
  'comments.list.tabsAriaLabel': 'Comment status filter',
  'comments.list.tabUnresolved': 'Unresolved',
  'comments.list.tabResolved': 'Resolved',
  'comments.list.emptyUnresolved': 'No unresolved comments.',
  'comments.list.emptyResolved': 'No resolved comments.',
  'comments.list.resolveAgentRepliedOne': 'Resolve 1 Agent-replied comment',
  'comments.list.resolveAgentReplied': 'Resolve {count} Agent-replied comments',
  'comments.list.resolvingAgentReplied': 'Resolving…',
  'comments.error.document_not_found': 'This document no longer exists.',
  'comments.error.comments_unavailable':
    'Comments are unavailable for this document. Check whether its plugin is enabled.',
  'comments.error.comment_not_found': 'This comment no longer exists.',
  'comments.error.comment_exists': 'This comment has already been submitted.',
  'comments.error.part_not_found': 'The referenced content no longer exists.',
  'comments.error.quote_not_found': 'The quoted text has changed and could not be located.',
  'comments.error.not_allowed': 'You do not have permission to perform this action.',
  'comments.error.comment_failed': 'Submission failed. Please try again.',
};

registerMessageCatalogs({ owner: 'comments', catalogs: { 'zh-CN': zh, 'en-US': en } });
import.meta.hot?.dispose(() => {
  unregisterMessageCatalogOwner('comments');
});

export type CommentMessageKey = keyof typeof zh;

export function useCommentsMessages() {
  const localization = useLocalization();
  return {
    locale: localization.currentLocale,
    t: localization.t,
    message: (key: CommentMessageKey, params?: Readonly<Record<string, string | number>>) =>
      localization.message(key, zh[key], params),
  };
}

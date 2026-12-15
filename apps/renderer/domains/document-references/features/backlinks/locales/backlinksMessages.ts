import { registerMessageCatalogs, unregisterMessageCatalogOwner, useLocalization } from '@/app/localization';
const zh = {
  'backlinks.title': '被引用',
  'backlinks.loading': '正在加载引用…',
  'backlinks.empty': '此文档尚未被引用。',
  'backlinks.summary': '{documents} 个文档中的 {references} 处引用',
  'backlinks.summaryWithMentions': '{documents} 个文档中的 {references} 处引用，另有 {mentions} 处可能提及',
  'backlinks.summaryMentionsOnly': '还没有文档引用它，另有 {mentions} 处可能提及',
  'backlinks.group.confirmed': '正式引用',
  'backlinks.group.pending': '待接受',
  'backlinks.group.pendingNote': 'Agent 提议新增的引用，在“{title}”里接受后才算正式引用。',
  'backlinks.group.pendingNoteMany': 'Agent 提议新增的引用，在各自的文档里接受后才算正式引用。',
  'backlinks.group.mentions': '可能提及',
  'backlinks.group.mentionsNote': '文字里写到了这篇文档的名字，但没有建立引用。',
  'backlinks.group.mentionsTruncated': '写到名字的地方较多，只列出前 {count} 处。',
  'backlinks.count': '{count} 处引用',
  'backlinks.pendingRemoval': '待删除',
  'backlinks.pendingRemovalHint': 'Agent 的修订会删掉这一处，接受后不再算引用',
  'backlinks.link': '设为引用',
  'backlinks.linkBlocked': '这一段有待处理的修订，处理后才能设为引用',
  'backlinks.linkNotice.pending_revision': '那一段刚有了待处理的修订，处理后才能设为引用。',
  'backlinks.linkNotice.mention_changed': '那处文字已经改动，列表已刷新。',
  'backlinks.linkNotice.unavailable': '来源文档已删除或移出项目，列表已刷新。',
  'backlinks.refresh': '刷新列表',
  'backlinks.error': '引用列表或来源文档暂不可用，请刷新后重试。',
} as const;
const en: Record<keyof typeof zh, string> = {
  'backlinks.title': 'Referenced by',
  'backlinks.loading': 'Loading references…',
  'backlinks.empty': 'No documents reference this document yet.',
  'backlinks.summary': '{references} references in {documents} documents',
  'backlinks.summaryWithMentions': '{references} references in {documents} documents, plus {mentions} possible mentions',
  'backlinks.summaryMentionsOnly': 'No references yet, {mentions} possible mentions',
  'backlinks.group.confirmed': 'References',
  'backlinks.group.pending': 'Pending',
  'backlinks.group.pendingNote': 'Proposed by the Agent. They count once accepted in “{title}”.',
  'backlinks.group.pendingNoteMany': 'Proposed by the Agent. They count once accepted in their documents.',
  'backlinks.group.mentions': 'Possible mentions',
  'backlinks.group.mentionsNote': 'The text names this document but does not link to it.',
  'backlinks.group.mentionsTruncated': 'Many mentions found. Showing the first {count}.',
  'backlinks.count': '{count} references',
  'backlinks.pendingRemoval': 'To be removed',
  'backlinks.pendingRemovalHint': 'An Agent revision removes this reference once accepted',
  'backlinks.link': 'Link',
  'backlinks.linkBlocked': 'This paragraph has a pending revision. Resolve it before linking.',
  'backlinks.linkNotice.pending_revision': 'That paragraph now has a pending revision. Resolve it before linking.',
  'backlinks.linkNotice.mention_changed': 'That text has changed. The list has been refreshed.',
  'backlinks.linkNotice.unavailable': 'The source document was deleted or moved out of the project. The list has been refreshed.',
  'backlinks.refresh': 'Refresh list',
  'backlinks.error': 'References or the source document are unavailable. Refresh and try again.',
};
registerMessageCatalogs({ owner: 'document-references', catalogs: { 'zh-CN': zh, 'en-US': en } });
import.meta.hot?.dispose(() => {
  unregisterMessageCatalogOwner('document-references');
});
export type BacklinksMessageKey = keyof typeof zh;
export function useBacklinksMessages() {
  const locale = useLocalization();
  return {
    message: (key: BacklinksMessageKey, params?: Readonly<Record<string, string | number>>) =>
      locale.message(key, zh[key], params),
  };
}

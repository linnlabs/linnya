import { excerptDocumentCommentText, toCommentThread } from '@app/schemas';
import { readBlockText } from '@linnya/markdown-document-core/block-text';
import type { DocumentCommentTable } from 'src/domains/comments';
import { applyMarkdownAnnotationMutations } from '../../annotations/functions/applyMarkdownAnnotationMutations';
import { importMarkdownToDocJsonSync, type MarkdownDocJson, type ProseMirrorJsonNode } from '../../normalization/runtime';
import { collectMarkdownAnnotations } from '../functions/collectMarkdownAnnotations';
import { addKeptComments, toMarkdownAnnotation } from '../functions/writeMarkdownAnnotation';

const readBlockIds = (document: MarkdownDocJson) => new Set(document.content.map(root => root.attrs?.id));

/** 段落回来了：同一个编号以正文里那条为准，正文里没有就挂到原来那一段。取回的不再留在表里。 */
function takeBackComments(document: MarkdownDocJson, table: DocumentCommentTable): MarkdownDocJson {
  const present = new Map(collectMarkdownAnnotations(document).map(item => [item.annotation.id, item]));
  const blockIds = readBlockIds(document);
  const returning = table.threads().filter(thread => present.has(thread.id) || blockIds.has(thread.target.part));
  // 在表里已经删除、又跟着正文回来的，也要去掉表里那份，否则下一次转存会撞上同一个编号。
  table.discard([...present.keys(), ...returning.map(thread => thread.id)]);

  return applyMarkdownAnnotationMutations({
    document,
    insertions: returning.filter(thread => !present.has(thread.id)).map(thread => ({
      blockId: thread.target.part, annotation: addKeptComments(toMarkdownAnnotation(thread), thread),
    })),
    updates: returning.flatMap(thread => {
      const placed = present.get(thread.id);
      if (!placed) return [];
      const annotation = addKeptComments(placed.annotation, thread);
      return annotation === placed.annotation ? [] : [{ blockId: placed.blockId, annotation }];
    }),
    deletions: [],
  });
}

/**
 * 正文每存一个新版本时，让评论跟上段落的去留。只在存版本的那一处、同一个写事务里调用。
 *
 * 只看段落：段落没了，评论没有地方可放，转存到评论表；段落还在、批注没了，是有人删了评论，不转存。
 * 返回要存的正文，没有取回评论时就是传进来的那一份。
 */
export function settleMarkdownComments(input: {
  /** 上一版正文；没有上一版、没有批注或已确认没有移除段落时为 null。 */
  readonly previous: MarkdownDocJson | null;
  readonly next: MarkdownDocJson;
  readonly table: DocumentCommentTable;
  /** 待确认新增的段落在正文里还是空的，摘录取它将要写入的文字。 */
  readonly readPendingMarkdown: (blockId: string) => string | null;
}): MarkdownDocJson {
  const { previous, table } = input;
  const next = table.isEmpty() ? input.next : takeBackComments(input.next, table);
  if (!previous) return next;

  const blockIds = readBlockIds(next);
  const removed = previous.content.filter(root => !blockIds.has(root.attrs?.id));
  if (removed.length === 0) return next;
  const lost = collectMarkdownAnnotations({ ...previous, content: removed });
  if (lost.length === 0) return next;

  // 批注可以跟着文字搬到别的段落（例如剪切后粘贴），编号还在正文里就没有丢。
  const present = new Set(collectMarkdownAnnotations(next).map(item => item.annotation.id));
  const removedById = new Map(removed.map(root => [root.attrs?.id, root]));
  table.add(lost.filter(item => !present.has(item.annotation.id)).map(item => toCommentThread(
    item, excerptRoot(removedById.get(item.blockId)) ?? excerptRoot(importRoot(input.readPendingMarkdown(item.blockId))),
  )));
  return next;
}

const excerptRoot = (root: ProseMirrorJsonNode | undefined): string | null =>
  excerptDocumentCommentText(root ? readBlockText(root) : null);

const importRoot = (markdown: string | null): ProseMirrorJsonNode | undefined =>
  markdown ? importMarkdownToDocJsonSync(markdown).docJson?.content[0] : undefined;

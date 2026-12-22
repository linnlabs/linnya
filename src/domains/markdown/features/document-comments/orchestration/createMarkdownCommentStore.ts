import {
  createMarkdownAnnotation,
  excerptDocumentCommentText,
  locateDocumentCommentQuote,
  writeMarkdownAnnotationAuthor,
  type DocumentCommentQuote,
  type MarkdownAnnotation,
  type MarkdownRevisionSnapshot,
} from '@app/schemas';
import { describeBlockName } from '@linnya/markdown-document-core/block-text';
import {
  DocumentCommentError,
  resolveCommentQuoteText,
  sortPlacedCommentThreads,
  type DocumentCommentStore,
} from 'src/domains/comments';
import { resolveBlockIdFromRef } from 'src/shared/utils/refIdGenerator';
import {
  commitMarkdownAnnotationChanges,
  type MarkdownAnnotationDeletion,
  type MarkdownAnnotationInsertion,
  type MarkdownAnnotationMutationStore,
  type MarkdownAnnotationUpdate,
} from '../../annotations';
import type { MarkdownDocJson } from '../../normalization/runtime';
import { projectMarkdownEditorPendingRevisions, type PendingRevision } from '../../pending-revisions';
import {
  collectMarkdownAnnotations,
  toCommentReply,
  toCommentThread,
  type PlacedMarkdownAnnotation,
} from '../functions/markdownAnnotationThreads';
import { readAnnotatedBlockTexts, type MarkdownBlockTexts } from './readAnnotatedBlockTexts';

export interface MarkdownCommentDocumentStore extends MarkdownAnnotationMutationStore {
  getEditorSnapshot(documentId: string): {
    readonly content: MarkdownDocJson;
    readonly versionNumber: number;
    readonly pendings: PendingRevision[];
  };
  hydratePendingDocumentReferences(content: unknown, metadata: unknown): MarkdownDocJson;
}

/** 先按现在的正文找，再按接受修订后的样子找；两处都不完整时取找到了开头的那个。 */
function locateInBlock(texts: MarkdownBlockTexts, quote: DocumentCommentQuote) {
  const baseline = locateDocumentCommentQuote(texts.baseline, quote);
  if (baseline?.intact || !texts.accepted) return baseline;
  const accepted = locateDocumentCommentQuote(texts.accepted, quote);
  return accepted?.intact ? accepted : baseline ?? accepted;
}

/** 待确认新增的块在正文里还是空的，摘录取它将要写入的文字。 */
function excerptBlock(texts: MarkdownBlockTexts): string | null {
  return excerptDocumentCommentText(texts.baseline(0))
    ?? excerptDocumentCommentText(texts.accepted?.(0) ?? null);
}

const toIsoTime = (at: number): string => new Date(at).toISOString();

/**
 * Markdown 的评论存放处：评论就是正文里的批注，每次改动随正文存成一个新版本。
 *
 * 删除是真的从正文里去掉，不做标记：批注要跟着文件导出、由 Agent 按文件读写，带着“已删除”的批注走会露出来。
 * 所以这里撤不回来，撤回由编辑器完成。
 */
export function createMarkdownCommentStore(params: {
  readonly store: MarkdownCommentDocumentStore;
  readonly documentId: string;
  /** 写完的正文要仍能交给编辑器打开；抛错则这次评论不保存。 */
  readonly checkSnapshot: (snapshot: MarkdownRevisionSnapshot) => void;
  /** 事务提交后、确有改动时调用一次。 */
  readonly onChanged: (versionNumber: number) => void;
}): DocumentCommentStore {
  const { store, documentId } = params;

  const readTexts = (document: MarkdownDocJson, pendings: readonly PendingRevision[]) => readAnnotatedBlockTexts({
    document,
    pendings,
    hydrateReferences: (content, metadata) => store.hydratePendingDocumentReferences(content, metadata),
  });

  return {
    async list(threadIds) {
      const { content, pendings } = store.getEditorSnapshot(documentId);
      const wanted = threadIds && new Set(threadIds);
      const placed = collectMarkdownAnnotations(content).filter(item => !wanted || wanted.has(item.annotation.id));
      // 多数文档没有批注，不为它们解析待审修订。
      if (placed.length === 0) return [];
      const textsOf = await readTexts(content, pendings);
      return sortPlacedCommentThreads(placed.map(item => {
        const texts = textsOf(item.blockId);
        const { quote } = item.annotation;
        const match = quote ? locateInBlock(texts, quote) : null;
        return {
          thread: {
            ...toCommentThread(item, excerptBlock(texts)),
            anchor: !quote || match?.intact ? 'current' : 'changed',
          },
          order: texts.index,
          start: match?.start ?? 0,
        };
      }));
    },

    async resolvePart(part) {
      const { content } = store.getEditorSnapshot(documentId);
      const blockIds = content.content.flatMap(root => {
        const id = root.attrs?.id;
        return typeof id === 'string' ? [id] : [];
      });
      if (blockIds.includes(part)) return part;
      const resolved = resolveBlockIdFromRef(part, blockIds);
      if (resolved) return resolved;
      throw new DocumentCommentError('part_not_found');
    },

    async resolveQuote(part, text) {
      const { content, pendings } = store.getEditorSnapshot(documentId);
      const root = content.content.find(block => block.attrs?.id === part);
      if (!root) throw new DocumentCommentError('part_not_found');
      const texts = (await readTexts(content, pendings))(part);
      const baseline = resolveCommentQuoteText(texts.baseline(0), text);
      if (baseline.status === 'ok' || !texts.accepted) return baseline;
      const accepted = resolveCommentQuoteText(texts.accepted(0), text);
      if (accepted.status === 'ok') return accepted;
      return baseline.status === 'ambiguous' ? baseline : accepted;
    },

    async resolveTarget(part, quote) {
      const { content, pendings } = store.getEditorSnapshot(documentId);
      const root = content.content.find(block => block.attrs?.id === part);
      if (!root) throw new DocumentCommentError('part_not_found');
      const texts = (await readTexts(content, pendings))(part);
      if (quote && !locateInBlock(texts, quote)?.intact) throw new DocumentCommentError('quote_not_found');
      return {
        part,
        quote,
        label: describeBlockName(root),
        excerpt: quote ? excerptDocumentCommentText(quote.text) : excerptBlock(texts),
      };
    },

    write(operation) {
      const { result, versionNumber } = store.runInTransaction(() => {
        const document = store.getDocument(documentId);
        const annotations = collectMarkdownAnnotations(document);
        const updates: MarkdownAnnotationUpdate[] = [];
        const deletions: MarkdownAnnotationDeletion[] = [];
        const insertions: MarkdownAnnotationInsertion[] = [];

        const locate = (commentId: string) => {
          for (const placed of annotations) {
            if (placed.annotation.id === commentId) return { placed, reply: null };
            const reply = placed.annotation.replies.find(value => value.id === commentId);
            if (reply) return { placed, reply };
          }
          return null;
        };
        const require = (commentId: string) => {
          const found = locate(commentId);
          if (!found) throw new DocumentCommentError('comment_not_found');
          return found;
        };
        const update = ({ blockId, annotation }: PlacedMarkdownAnnotation, change: Partial<MarkdownAnnotation>) => {
          updates.push({ blockId, annotation: { ...annotation, ...change } });
        };

        const result = operation({
          exists: commentId => locate(commentId) !== null,

          find(commentId) {
            const found = locate(commentId);
            return found && { thread: toCommentThread(found.placed), reply: found.reply && toCommentReply(found.reply) };
          },

          insertThread({ id, author, body, createdAt, target }) {
            // 核对原文与写入之间隔着一次异步解析，这一段可能刚被删掉。
            if (!document.content.some(root => root.attrs?.id === target.part)) {
              throw new DocumentCommentError('part_not_found');
            }
            insertions.push({
              blockId: target.part,
              annotation: createMarkdownAnnotation({
                id,
                content: body,
                ...writeMarkdownAnnotationAuthor(author),
                timestamp: toIsoTime(createdAt),
                ...(target.quote ? { quote: target.quote } : {}),
              }),
            });
          },

          insertReply(threadId, reply) {
            const { placed } = require(threadId);
            const createdAt = toIsoTime(reply.createdAt);
            update(placed, {
              updatedAt: createdAt,
              replies: [...placed.annotation.replies, {
                id: reply.id, content: reply.body, createdAt, ...writeMarkdownAnnotationAuthor(reply.author),
              }],
            });
          },

          updateBody(commentId, body, at) {
            const { placed, reply } = require(commentId);
            const updatedAt = toIsoTime(at);
            update(placed, reply
              ? {
                  updatedAt,
                  replies: placed.annotation.replies.map(value => value === reply ? { ...value, content: body } : value),
                }
              : { updatedAt, content: body });
          },

          remove(commentId, at) {
            const { placed, reply } = require(commentId);
            if (!reply) {
              deletions.push({ blockId: placed.blockId, annotationId: commentId });
              return;
            }
            update(placed, {
              updatedAt: toIsoTime(at),
              replies: placed.annotation.replies.filter(value => value !== reply),
            });
          },

          // 撤回由编辑器完成，见编辑器 Annotation：删掉的批注已经不在正文里，这里没有可以取回的。
          restore: commentId => locate(commentId)?.placed.annotation.id ?? null,

          setResolved(threadIds, resolvedAt, at) {
            for (const threadId of threadIds) {
              update(require(threadId).placed, {
                state: resolvedAt === null ? 'confirmed' : 'resolved',
                resolvedAt: resolvedAt === null ? null : toIsoTime(resolvedAt),
                updatedAt: toIsoTime(at),
              });
            }
          },
        });

        const version = commitMarkdownAnnotationChanges({ store, documentId, insertions, updates, deletions });
        if (!version) return { result, versionNumber: null };
        const saved = store.getEditorSnapshot(documentId);
        params.checkSnapshot({
          content: saved.content,
          versionNumber: saved.versionNumber,
          pendingRevisions: projectMarkdownEditorPendingRevisions(saved.pendings),
        });
        return { result, versionNumber: version.version_number };
      });
      if (versionNumber !== null) params.onChanged(versionNumber);
      return result;
    },
  };
}

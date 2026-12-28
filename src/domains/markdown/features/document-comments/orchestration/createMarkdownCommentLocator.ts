import { readBlockText } from '@linnya/markdown-document-core/block-text';
import {
  DocumentCommentError,
  resolveCommentQuoteText,
  type DocumentCommentQuoteTextResolution,
} from 'src/domains/comments';
import { resolveBlockIdFromRef } from 'src/shared/utils/refIdGenerator';
import { importMarkdownToDocJson, type MarkdownDocJson } from '../../normalization/runtime';
import type { PendingRevision } from '../../pending-revisions';
import { readAnnotatedBlockTexts, type MarkdownBlockTexts } from './readAnnotatedBlockTexts';

export interface MarkdownCommentLocatorStore {
  getEditorSnapshot(documentId: string): {
    readonly content: MarkdownDocJson;
    readonly pendings: readonly PendingRevision[];
  };
  hydratePendingDocumentReferences(content: unknown, metadata: unknown): MarkdownDocJson;
}

export type MarkdownCommentLocator = (
  partOrRef: string,
  words: string | null,
) => Promise<{
  readonly part: string;
  readonly match: DocumentCommentQuoteTextResolution | null;
}>;

async function parseSingleBlockText(words: string): Promise<string | null> {
  const { docJson } = await importMarkdownToDocJson(words);
  if (!docJson || docJson.content.length !== 1) return null;
  const text = readBlockText(docJson.content[0]);
  return text !== null && text !== words ? text : null;
}

/**
 * 一次读取正文与待审修订，返回可反复调用的定位函数。
 * Agent 从 read_file 和审阅材料里看到的是 Markdown 源文，所以原样找不到时把给的字按 Markdown 解析后再找。
 */
export async function createMarkdownCommentLocator(params: {
  readonly store: MarkdownCommentLocatorStore;
  readonly documentId: string;
}): Promise<MarkdownCommentLocator> {
  const { store, documentId } = params;
  const { content, pendings } = store.getEditorSnapshot(documentId);
  const blockIds = content.content.flatMap(root => typeof root.attrs?.id === 'string' ? [root.attrs.id] : []);
  const textsOf = await readAnnotatedBlockTexts({
    document: content,
    pendings,
    hydrateReferences: (value, metadata) => store.hydratePendingDocumentReferences(value, metadata),
  });

  return async (partOrRef, words) => {
    const part = blockIds.includes(partOrRef) ? partOrRef : resolveBlockIdFromRef(partOrRef, blockIds);
    if (!part) throw new DocumentCommentError('part_not_found');
    if (words === null) return { part, match: null };

    let parsedWords: Promise<string | null> | undefined;
    const resolveIn = async (text: string | null): Promise<DocumentCommentQuoteTextResolution> => {
      const literal = resolveCommentQuoteText(text, words);
      if (literal.status !== 'not_found') return literal;
      parsedWords ??= parseSingleBlockText(words);
      const markdownWords = await parsedWords;
      return markdownWords === null ? literal : resolveCommentQuoteText(text, markdownWords);
    };

    const texts: MarkdownBlockTexts = textsOf(part);
    const baseline = await resolveIn(texts.baseline(0));
    if (baseline.status === 'ok' || !texts.accepted) return { part, match: baseline };
    const accepted = await resolveIn(texts.accepted(0));
    return { part, match: accepted.status !== 'ok' && baseline.status === 'ambiguous' ? baseline : accepted };
  };
}

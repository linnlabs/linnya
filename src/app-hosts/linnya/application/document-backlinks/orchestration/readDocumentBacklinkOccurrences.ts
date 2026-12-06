import type Database from 'better-sqlite3';
import {
  DocumentReferencePresentationRequestSchema,
  JsonValueSchema,
  type DocumentBacklink,
  type DocumentBacklinkMention,
  type DocumentBacklinkOccurrence,
  type DocumentBacklinkOccurrences,
} from '@app/schemas';
import { readMentionPhrase } from '@linnya/markdown-document-core/reference-occurrences';
import { readWorkspaceReferenceRoots } from '@linnya/markdown-document-core/references';
import { createDocumentReferenceOperations } from 'src/domains/document-references';
import { createMarkdownReadDatabase, MarkdownDocumentContentError, MarkdownDocumentVersionReader, type MarkdownDocumentService } from 'src/domains/markdown';
import { findMarkdownTextMentions, readMarkdownBacklinkOccurrences } from 'src/domains/markdown/features/document-references';
import { listWorkspaceDocumentIds, readWorkspaceDocumentIdentity } from 'src/features/workspace/infrastructure/sqlite/workspaceDocumentProjection';
import { createMarkdownDocumentStore } from '../../markdown-image-assets';
import { createBacklinkAtomText } from '../functions/backlinkAtomText';

/** 写到名字的地方最多列这么多处：名字很常见时（例如“周报”）不至于把整个项目翻出来。 */
const MENTION_LIMIT = 50;
const MARKDOWN_NODE_TYPE = 'document';

type Identity = NonNullable<ReturnType<typeof readWorkspaceDocumentIdentity>>;

/**
 * 单篇正文损坏时只影响它自己（与打开文档的约定一致）：列表里这一篇不给前后文，其他来源照常列出。
 * 正文在这里转成通用 JSON，之后的前后文、提及都按 markdown-document-core 的 JSON 规则读。
 */
function readMarkdownBody(store: MarkdownDocumentService, documentId: string) {
  try {
    return { content: JsonValueSchema.parse(store.getDocument(documentId)), pendings: store.getPendingRevisions(documentId) };
  } catch (error) {
    if (error instanceof MarkdownDocumentContentError) return null;
    throw error;
  }
}

function documentLevelRow(source: Identity, referenceCount: number): DocumentBacklinkOccurrence {
  return {
    sourceDocumentId: source.id, sourceTitle: source.name, sourceNodeType: source.nodeType,
    state: 'confirmed', referenceId: null, referenceCount, blockId: null, section: null, context: null, pendingRemoval: false,
  };
}

/**
 * “被引用”按每一处列出：正式引用、待接受（只在 Agent 修订里）、可能提及（写了名字没建引用）。
 * 来源范围沿用引用索引的规则：与目标同项目、不在回收站；目标本身越界或已删除时什么都不给。
 */
export function readDocumentBacklinkOccurrences(db: Database.Database, input: unknown): DocumentBacklinkOccurrences {
  const request = DocumentReferencePresentationRequestSchema.parse(input);
  const read = (id: string) => readWorkspaceDocumentIdentity(db, id);
  const target = read(request.documentId);
  if (!target || target.projectId !== request.projectId || target.deletedAt !== null)
    return { documentCount: 0, references: [], mentions: [], mentionPhrase: null, mentionsTruncated: false };
  const store = createMarkdownDocumentStore(db);
  const targetBody = target.nodeType === MARKDOWN_NODE_TYPE ? readMarkdownBody(store, target.id) : null;
  const atomText = createBacklinkAtomText(
    { documentId: target.id, title: target.name, roots: targetBody ? readWorkspaceReferenceRoots(targetBody.content) : [] },
    id => {
      const node = read(id);
      return node && node.deletedAt === null && node.projectId === target.projectId ? node.name : null;
    },
  );

  const bySource = new Map<string, DocumentBacklink[]>();
  for (const link of createDocumentReferenceOperations(db, { read }).listBacklinks(target.id))
    bySource.set(link.sourceDocumentId, [...(bySource.get(link.sourceDocumentId) ?? []), link]);

  const references: DocumentBacklinkOccurrence[] = [];
  for (const [sourceId, links] of bySource) {
    const source = read(sourceId);
    if (!source) continue;
    const body = source.nodeType === MARKDOWN_NODE_TYPE ? readMarkdownBody(store, sourceId) : null;
    if (!body) {
      references.push(documentLevelRow(source, links.length));
      continue;
    }
    const occurrences = readMarkdownBacklinkOccurrences({
      ...body,
      sourceTitle: source.name,
      atomText,
      hydratePending: (content, metadata) => store.hydratePendingDocumentReferences(content, metadata),
    }, new Set(links.map(link => link.referenceId)));
    for (const occurrence of occurrences)
      references.push({
        sourceDocumentId: source.id, sourceTitle: source.name, sourceNodeType: source.nodeType,
        state: occurrence.state, referenceId: occurrence.referenceId, referenceCount: 1,
        blockId: occurrence.blockId, section: occurrence.section, context: occurrence.context, pendingRemoval: occurrence.pendingRemoval,
      });
  }

  const mentionPhrase = readMentionPhrase(target.name);
  const { mentions, truncated } = mentionPhrase
    ? readMentions(db, store, { documentId: target.id, projectId: request.projectId }, mentionPhrase, atomText)
    : { mentions: [], truncated: false };
  return {
    documentCount: new Set(references.map(reference => reference.sourceDocumentId)).size,
    references,
    mentions,
    mentionPhrase,
    mentionsTruncated: truncated,
  };
}

function readMentions(
  db: Database.Database,
  store: MarkdownDocumentService,
  target: { readonly documentId: string; readonly projectId: string },
  phrase: string,
  atomText: Parameters<typeof findMarkdownTextMentions>[0]['atomText'],
): { mentions: DocumentBacklinkMention[]; truncated: boolean } {
  const documentIds = listWorkspaceDocumentIds(db, { projectId: target.projectId, nodeType: MARKDOWN_NODE_TYPE }).filter(id => id !== target.documentId);
  // 按文档名排，每次打开顺序一样。
  const candidates = new MarkdownDocumentVersionReader(createMarkdownReadDatabase(db)).listLatestContaining(documentIds, phrase)
    .flatMap(id => readWorkspaceDocumentIdentity(db, id) ?? [])
    .sort((left, right) => left.name.localeCompare(right.name, 'zh-CN'));
  const mentions: DocumentBacklinkMention[] = [];
  for (const source of candidates) {
    const body = readMarkdownBody(store, source.id);
    if (!body) continue;
    for (const mention of findMarkdownTextMentions({ ...body, sourceTitle: source.name, atomText }, phrase)) {
      if (mentions.length === MENTION_LIMIT) return { mentions, truncated: true };
      mentions.push({ sourceDocumentId: source.id, sourceTitle: source.name, sourceNodeType: source.nodeType, ...mention });
    }
  }
  return { mentions, truncated: false };
}

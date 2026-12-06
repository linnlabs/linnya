import type Database from 'better-sqlite3';
import { JsonValueSchema, type JsonValue, type MarkdownBlockExtractionBlocker, type MarkdownBlockExtractionRequest } from '@app/schemas';
import { createDocumentReferenceOperations } from 'src/domains/document-references';
import {
  countExtractedBlockReferences,
  countSourceReferencesOutsideExtraction,
  hasExtractionPendingConflict,
  readBlockExtractionSelection,
  type BlockExtractionSelection,
  type ExtractedBlocksTarget,
  type MarkdownDocumentService,
} from 'src/domains/markdown';
import { readWorkspaceDocumentIdentity } from 'src/features/workspace/infrastructure/sqlite/workspaceDocumentProjection';

const MARKDOWN_NODE_TYPE = 'document';

type Identity = NonNullable<ReturnType<typeof readWorkspaceDocumentIdentity>>;

/** 一篇 Markdown 文档此刻的正文、版本与待处理修订。 */
export interface MarkdownBody {
  readonly identity: Identity;
  readonly content: JsonValue;
  readonly versionNumber: number;
  readonly pendings: ReturnType<MarkdownDocumentService['getPendingRevisions']>;
}

function readBody(store: MarkdownDocumentService, identity: Identity): MarkdownBody {
  const version = store.getLatestVersion(identity.id);
  if (!version) throw new Error(`Markdown document version missing: ${identity.id}`);
  return {
    identity,
    content: JsonValueSchema.parse(store.getDocument(identity.id)),
    versionNumber: version.version_number,
    pendings: store.getPendingRevisions(identity.id),
  };
}

/** 与目标同项目、不在回收站的 Markdown 文档。 */
function readVisibleMarkdown(db: Database.Database, documentId: string, projectId: string): Identity | null {
  const identity = readWorkspaceDocumentIdentity(db, documentId);
  return identity && identity.deletedAt === null && identity.projectId === projectId && identity.nodeType === MARKDOWN_NODE_TYPE ? identity : null;
}

/** 读到原文：已删除、移出项目或不是 Markdown 时返回 null。 */
export function readExtractionSource(db: Database.Database, store: MarkdownDocumentService, request: MarkdownBlockExtractionRequest): MarkdownBody | null {
  const identity = readVisibleMarkdown(db, request.documentId, request.projectId);
  return identity ? readBody(store, identity) : null;
}

export type ExtractionState =
  | { readonly status: 'unavailable' }
  | { readonly status: 'blocked'; readonly blocker: MarkdownBlockExtractionBlocker }
  | {
    readonly status: 'ready';
    readonly selection: BlockExtractionSelection;
    readonly target: ExtractedBlocksTarget;
    /** 有引用指向被抽走部分、需要改写的其他文档（不含原文）。 */
    readonly referencing: readonly MarkdownBody[];
    readonly referenceCount: number;
  };

/**
 * 预览和抽出共用的检查：抽哪些块、别处有多少引用指向它们、有没有挡住抽出的待处理修订。
 * 引用来源只看与原文同项目、不在回收站的 Markdown：其他文档类型的引用只能指整篇，抽走一节不影响它们。
 */
export function readExtractionState(
  db: Database.Database,
  store: MarkdownDocumentService,
  request: MarkdownBlockExtractionRequest,
  source: MarkdownBody,
): ExtractionState {
  const selection = readBlockExtractionSelection(source.content, request.blockId);
  if (selection === null) return { status: 'unavailable' };
  if (selection === 'whole_document') return { status: 'blocked', blocker: { reason: 'whole_document' } };
  const moved = new Set(selection.blockIds);
  if (source.pendings.some(pending => moved.has(pending.target_block_id))) return { status: 'blocked', blocker: { reason: 'pending_revision' } };
  const target: ExtractedBlocksTarget = { sourceDocumentId: source.identity.id, blockIds: moved };

  const referencingIds = new Set(createDocumentReferenceOperations(db, { read: id => readWorkspaceDocumentIdentity(db, id) })
    .listBacklinks(source.identity.id)
    .map(link => link.sourceDocumentId));
  referencingIds.delete(source.identity.id);
  const referencing: MarkdownBody[] = [];
  let referenceCount = 0;
  for (const body of [source, ...[...referencingIds].flatMap(id => {
    const identity = readVisibleMarkdown(db, id, request.projectId);
    return identity ? [readBody(store, identity)] : [];
  })]) {
    if (hasExtractionPendingConflict(body.content, body.pendings, target)) {
      return { status: 'blocked', blocker: { reason: 'referencing_pending_revision', documentId: body.identity.id, title: body.identity.name } };
    }
    if (body === source) {
      referenceCount += countSourceReferencesOutsideExtraction(source.content, target);
      continue;
    }
    const count = countExtractedBlockReferences(body.content, target);
    if (count === 0) continue;
    referenceCount += count;
    referencing.push(body);
  }
  return { status: 'ready', selection, target, referencing, referenceCount };
}

import { buildMarkdownReferenceReadProjection } from '../../document-references';
import { createMarkdownFileWriteSourceKey } from '../../../shared/markdownDocumentSourceKey';
import type { MarkdownReadDatabase } from '../../../definitions/markdownReadDatabase';
import { MarkdownDocumentVersionReader } from '../../document-storage';
import { MarkdownPendingRevisionReader } from '../../pending-revisions';
import { parseMarkdownDocJson, validateMarkdownDocJson } from '../../normalization';
import { serializeMarkdownBlocks } from '../../../shared/markdownBlockProjection';
import type { MarkdownVfsContent } from '../definitions/markdownVfsContent';
import { buildMarkdownCitationReadProjection } from './buildMarkdownCitationReadProjection';

function readSource(params: { readonly db: MarkdownReadDatabase; readonly documentId: string }) {
  const version = new MarkdownDocumentVersionReader(params.db).getLatest(params.documentId);
  if (!version) return null;

  const parsed: unknown = JSON.parse(version.content_json);
  const content = validateMarkdownDocJson(parseMarkdownDocJson(parsed));
  const pendings = new MarkdownPendingRevisionReader(params.db)
    .getPendingRevisions(params.documentId);
  return {
    version, content, pendings,
    sourceKey: () => createMarkdownFileWriteSourceKey({ content, pendings, versionNumber: version.version_number }),
  };
}

/** 只核对来源时不必解析引用、引文和渲染整篇文字。待处理修订也会改变读者看到的正文。 */
export function readMarkdownSourceKey(db: MarkdownReadDatabase, documentId: string) {
  return readSource({ db, documentId })?.sourceKey() ?? null;
}

/**
 * 读取 Markdown 文档实体的 current 文本投影。
 *
 * 这里只认识 Markdown 表与文档内部结构，不解析 Workspace path，也不截断正文；路径解析和最终字符窗口
 * 仍由 Workspace VFS 拥有。损坏的持久化结构必须显式失败，不能伪装成空文件。
 */
export function readMarkdownVfsContent(params: {
  readonly db: MarkdownReadDatabase;
  readonly documentId: string;
}): MarkdownVfsContent | null {
  const source = readSource(params);
  if (!source) return null;
  const { version, content, pendings } = source;
  const references = buildMarkdownReferenceReadProjection(params.db.references, params.documentId, content, pendings);
  const currentView = buildMarkdownCitationReadProjection({
    content: references.content,
    pendings: references.pendings,
    viewMode: 'preview',
    skipBlockRefs: true,
  });

  // sourceKey 仅在文件写入/引用登记时消费；惰性计算并缓存结果，避免只读 grep 建索引时对每篇文档重复全量序列化和 SHA-256。
  const documentReferences: MarkdownVfsContent['metadata']['documentReferences'] = {
    sourceKey: '',
    bindings: references.bindings,
    unprojectableReferenceIds: references.unprojectableReferenceIds,
  };
  let cachedSourceKey: string | undefined;
  Object.defineProperty(documentReferences, 'sourceKey', {
    enumerable: true,
    configurable: true,
    get() {
      cachedSourceKey ??= source.sourceKey();
      return cachedSourceKey;
    },
  });

  return {
    contentType: 'text/markdown',
    text: serializeMarkdownBlocks(currentView.viewBlocks),
    metadata: {
      versionNumber: version.version_number,
      versionId: version.id,
      view: 'current',
      pendingCount: pendings.length,
      documentReferences,
    },
    citationProjection: currentView.citationProjection,
  };
}

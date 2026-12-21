import { buildMarkdownReferenceReadProjection } from '../../document-references';
import { createMarkdownFileWriteSourceKey } from '../../../shared/markdownDocumentSourceKey';
import { MarkdownDocumentVersionReader } from '../../document-storage';
import { sliceTextWindow, type WorkspaceDocumentReadData } from '@app/schemas';
import type { MarkdownReadDatabase } from '../../../definitions/markdownReadDatabase';
import { projectMarkdownDocumentImages } from '../functions/projectMarkdownDocumentImages';
import type {
  MarkdownDocumentReadProjection,
  MarkdownDocumentReadRequest,
  MarkdownDocumentReadStore,
} from '../definitions/markdownDocumentRead';
import { buildMarkdownDocumentImagesObservation } from '../functions/markdownDocumentImages';
import { buildMarkdownDocumentView } from '../functions/markdownDocumentView';
import { buildMarkdownOutline } from '../functions/markdownOutline';
import { buildMarkdownPendingDiffs } from '../functions/markdownPendingDiffs';
import { buildMarkdownReadPresentation } from '../functions/markdownReadPresentation';
import { buildMarkdownCitationReadProjection } from './buildMarkdownCitationReadProjection';

export async function readMarkdownDocumentView(params: {
  readonly request: MarkdownDocumentReadRequest;
  readonly readDb: MarkdownReadDatabase;
  readonly store: MarkdownDocumentReadStore;
}): Promise<MarkdownDocumentReadProjection> {
  // 正文只经严格 schema 读取一次；不合法的旧格式在这里直接拒绝，不做读取前转换。
  const content = params.store.getDocument(params.request.documentId);
  const pendings = params.store.getPendingRevisions(params.request.documentId);
  const images = projectMarkdownDocumentImages(content, params.request.viewMode === 'preview' ? pendings : []);
  const imagesObservation = buildMarkdownDocumentImagesObservation(images);
  const imageData = images.length > 0 ? { images } : {};

  if (params.request.structureOnly) {
    const window = sliceTextWindow(
      buildMarkdownOutline(content),
      params.request.offsetChars,
      params.request.maxChars,
      true,
    );
    return {
      data: {
        documentId: params.request.documentId,
        docType: 'markdown',
        documentName: params.request.documentName,
        truncatedByChars: window.truncated,
        totalTextLength: window.totalLength,
        nextOffset: window.nextOffset,
        presentation: { kind: 'text', text: window.text },
        ...imageData,
      },
      primaryObservation: window.text,
      trailingObservations: imagesObservation ? [imagesObservation] : [],
    };
  }

  const references = buildMarkdownReferenceReadProjection(params.readDb.references, params.request.documentId, content, pendings);
  const citationRead = buildMarkdownCitationReadProjection({
    content: references.content,
    pendings: references.pendings,
    viewMode: params.request.viewMode === 'preview' ? 'preview' : 'original',
  });
  const pendingDiffs = buildMarkdownPendingDiffs({
    baseBlocks: citationRead.baseBlocks,
    previewBlocks: params.request.viewMode === 'preview' ? citationRead.viewBlocks : undefined,
    pendings: references.pendings,
  });
  const viewBlocks = [...citationRead.viewBlocks];
  const view = buildMarkdownDocumentView(content, {
    documentId: params.request.documentId,
    offsetChars: params.request.offsetChars,
    maxChars: params.request.maxChars,
    preFlattenedBlocks: viewBlocks,
  });
  // 切片可能始于 HTML 中段。按真实根块范围扫描，不能对带 ref 和 XML 外壳的字符串再猜块边界。
  const window = view.presentationWindow;
  const projectWindow = (project: (text: string) => string, html: (text: string) => string) => {
    let cursor = 0;
    const parts: string[] = [];
    for (const range of window.blockRanges) {
      const start = Math.max(0, range.contentOffset - window.startOffset);
      const end = Math.min(window.text.length, range.endOffset - window.startOffset);
      const text = window.text.slice(start, end);
      parts.push(window.text.slice(cursor, start), range.block.html ? html(text) : project(text));
      cursor = end;
    }
    return parts.join('') + window.text.slice(cursor);
  };
  const presentation = (text: string) => buildMarkdownReadPresentation({
    window: { ...window, text },
    viewMode: params.request.viewMode,
    viewLabel: params.request.viewMode === 'preview' ? '修订稿' : '原文',
  });
  const data: WorkspaceDocumentReadData = {
    documentId: params.request.documentId,
    docType: 'markdown',
    documentName: params.request.documentName,
    truncatedByChars: view.truncatedByChars,
    totalTextLength: view.totalTextLength,
    nextOffset: view.nextOffset,
    presentation: presentation(window.text),
    details: { ...(pendingDiffs.length > 0 ? { pendingDiffs } : {}), documentReferences: { sourceKey: createMarkdownFileWriteSourceKey({ content, pendings, versionNumber: new MarkdownDocumentVersionReader(params.readDb).getLatest(params.request.documentId)?.version_number ?? null }), bindings: references.bindings, unprojectableReferenceIds: references.unprojectableReferenceIds } },
    ...imageData,
  };
  return {
    data,
    primaryObservation: view.documentViewText,
    projectCitations: project => {
      const body = projectWindow(project, source => source);
      return { primaryObservation: view.renderBody(body), presentation: presentation(body) };
    },
    trailingObservations: imagesObservation ? [imagesObservation] : [],
    citationWindow: {
      bodyWindow: projectWindow(text => text, () => '\n'),
      projection: citationRead.citationProjection,
    },
  };
}

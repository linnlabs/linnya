import type Database from 'better-sqlite3';
import { MarkdownBlockExtractionRequestSchema, type MarkdownBlockExtractionPreview } from '@app/schemas';
import { createMarkdownDocumentStore } from '../../markdown-image-assets';
import { readExtractionSource, readExtractionState } from './readExtractionState';

/**
 * 抽成新笔记的预览：抽哪些块、别处有多少引用会改指新笔记、多少条批注跟着走，以及默认名称。
 * 默认位置（原文所在文件夹）由列文件夹的接口一并给出。
 * 同时带回这次读到的原文版本与待处理修订，抽出时据此确认原文没有再变。
 */
export function previewMarkdownBlockExtraction(db: Database.Database, input: unknown): MarkdownBlockExtractionPreview {
  const request = MarkdownBlockExtractionRequestSchema.parse(input);
  const store = createMarkdownDocumentStore(db);
  const source = readExtractionSource(db, store, request);
  if (!source) return { status: 'unavailable' };
  const state = readExtractionState(db, store, request, source);
  if (state.status !== 'ready') return state;
  const { selection } = state;
  return {
    status: 'ready',
    kind: selection.kind,
    label: selection.label,
    endBefore: selection.endBefore,
    blockCount: selection.blockIds.length,
    subsections: [...selection.subsections],
    suggestedName: selection.suggestedName,
    referenceCount: state.referenceCount,
    annotationCount: selection.annotationIds.length,
    expectedVersionNumber: source.versionNumber,
    expectedPending: source.pendings.map(pending => ({ id: pending.id, revision: pending.revision })),
  };
}

import { isRecord } from '@linnya/foundation';
/**
 * @file blockEventToDocJson.ts
 * @description 将 WASM Markdown BlockEvent[] 转换为后端可落库的 doc JSON。
 */

import {
  generateEditorAnnotationId,
  generateEditorBlockId,
  generateEditorRootBlockId
} from 'src/shared/utils/idUtils';
import {
  admitMarkdownAnnotationComment,
  admitMarkdownImageEvent,
  readMarkdownImageReference,
  admitMarkdownChartFenceBody,
  isMarkdownChartFenceLanguage,
  isMarkdownEmptyBlockAnnotationAnchorComment,
  MarkdownAnnotationsSchema,
  MarkdownChartSpecInvalidError,
  type MarkdownAnnotation,
} from '@app/schemas';
import type {
  MarkdownDocJson,
  ProseMirrorJsonNode,
  WasmBlockEventLike,
  WasmContentFragmentLike,
  WasmMarkLike
} from './types';

const SUPPORTED_MARK_TYPES = new Set(['bold', 'italic', 'strike', 'code', 'link']);

export type MarkdownAnnotationCommentAdmitter = (
  comment: string,
  targetRootBlockIndex: number,
) => MarkdownAnnotation;

const admitImportedAnnotationComment: MarkdownAnnotationCommentAdmitter = comment => (
  admitMarkdownAnnotationComment(comment, {
    id: generateEditorAnnotationId(),
    author: 'User',
    timestamp: new Date().toISOString(),
    meta: { source: 'manual' },
  })
);

type UnknownRecord = Record<string, unknown>;



function readNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function readArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function toSupportedMarks(marks: WasmMarkLike[] | null | undefined): Array<{
  type: string;
  attrs?: Record<string, unknown>;
}> {
  if (!Array.isArray(marks) || marks.length === 0) {
    return [];
  }

  const result: Array<{ type: string; attrs?: Record<string, unknown> }> = [];
  const seenTypes = new Set<string>();
  for (const mark of marks) {
    if (!mark || typeof mark.type !== 'string') continue;
    if (!SUPPORTED_MARK_TYPES.has(mark.type)) continue;
    // parser-wasm can emit the same emphasis mark more than once when a link
    // is wrapped by the same emphasis delimiter (for example
    // `*[*label*](url)*`). ProseMirror's schema admits at most one mark of a
    // given type on a text node; preserve the first parser order and collapse
    // the duplicate before schema validation instead of rejecting otherwise
    // valid CommonMark with an opaque mark-collection error.
    if (seenTypes.has(mark.type)) continue;
    seenTypes.add(mark.type);
    result.push(
      isRecord(mark.attrs)
        ? { type: mark.type, attrs: mark.attrs }
        : { type: mark.type }
    );
  }
  return result;
}

function buildInlineNodes(
  nextBlockId: () => string,
  structured: WasmContentFragmentLike[] | null | undefined,
  rawFallback: string | null | undefined
): ProseMirrorJsonNode[] {
  const inlineNodes: ProseMirrorJsonNode[] = [];

  if (Array.isArray(structured) && structured.length > 0) {
    for (const fragment of structured) {
      if (!fragment || typeof fragment !== 'object') continue;

      if (fragment.type === 'text') {
        const text = typeof fragment.text === 'string' ? fragment.text : '';
        if (!text) continue;
        const marks = toSupportedMarks(fragment.marks);
        inlineNodes.push(marks.length > 0 ? { type: 'text', text, marks } : { type: 'text', text });
        continue;
      }

      if (fragment.type === 'inlineLatex') {
        const attrs = isRecord(fragment.attrs) ? fragment.attrs : {};
        const latexSource =
          typeof attrs.latexSource === 'string' ? attrs.latexSource : '';
        const marks = toSupportedMarks(fragment.marks);
        inlineNodes.push({
          type: 'inlineLatex',
          ...(marks.length > 0 ? { marks } : {}),
          attrs: {
            id: nextBlockId(),
            latexSource
          }
        });
        continue;
      }

      if (fragment.type === 'hardBreak') {
        const marks = toSupportedMarks(fragment.marks);
        inlineNodes.push(
          marks.length > 0 ? { type: 'hardBreak', marks } : { type: 'hardBreak' }
        );
      }
    }
  }

  if (inlineNodes.length === 0 && typeof rawFallback === 'string' && rawFallback.length > 0) {
    inlineNodes.push({ type: 'text', text: rawFallback });
  }

  return inlineNodes;
}

function buildTableRowsFromModel(model: UnknownRecord, nextBlockId: () => string): ProseMirrorJsonNode[] {
  const rows: ProseMirrorJsonNode[] = [];
  const withHeaderRow = model.with_header_row === true;
  const header = readArray(model.header);
  const bodyRows = readArray(model.rows);
  const alignments = readArray(model.alignments);
  const alignAt = (index: number): string | null => {
    const align = alignments[index];
    return align === 'left' || align === 'right' || align === 'center' ? align : null;
  };

  const buildCellContentBlock = (cellValue: unknown): ProseMirrorJsonNode | null => {
    if (!isRecord(cellValue)) return null;
    const inlineNodes = buildInlineNodes(
      nextBlockId,
      Array.isArray(cellValue.content) ? (cellValue.content as WasmContentFragmentLike[]) : null,
      null
    );
    return {
      type: 'tableCellContentBlock',
      attrs: {
        id: nextBlockId(),
        blockType: 'tableCellContent'
      },
      content: inlineNodes
    };
  };

  if (withHeaderRow && header.length > 0) {
    const headerCells: ProseMirrorJsonNode[] = [];
    for (const headerCell of header) {
      const contentBlock = buildCellContentBlock(headerCell);
      if (!contentBlock) continue;
      headerCells.push({
        type: 'tableHeader',
        attrs: {
          colspan: 1,
          rowspan: 1,
          colwidth: null,
          align: alignAt(headerCells.length),
          style: null
        },
        content: [contentBlock]
      });
    }
    if (headerCells.length > 0) {
      rows.push({
        type: 'tableRow',
        content: headerCells
      });
    }
  }

  for (const bodyRow of bodyRows) {
    if (!isRecord(bodyRow)) continue;
    const cellValues = readArray(bodyRow.cells);
    const cells: ProseMirrorJsonNode[] = [];
    for (const cellValue of cellValues) {
      const contentBlock = buildCellContentBlock(cellValue);
      if (!contentBlock) continue;
      cells.push({
        type: 'tableCell',
        attrs: {
          colspan: 1,
          rowspan: 1,
          colwidth: null,
          align: alignAt(cells.length),
          style: null
        },
        content: [contentBlock]
      });
    }
    if (cells.length > 0) {
      rows.push({
        type: 'tableRow',
        content: cells
      });
    }
  }

  return rows;
}

function normalizeBlockTypeName(blockType: string): string {
  return blockType.trim();
}

/**
 * 将 BlockEvent 序列转换为后端 doc JSON。
 */
export function convertBlockEventsToDocJson(
  blockEvents: WasmBlockEventLike[],
  admitAnnotationComment: MarkdownAnnotationCommentAdmitter = admitImportedAnnotationComment,
): MarkdownDocJson | null {
  if (!Array.isArray(blockEvents) || blockEvents.length === 0) {
    return null;
  }

  // 短 ID 在长文内可能重复。先保留引用身份，避免前面的新块占用后文图片的来源 ID。
  const usedIds = new Set<string>();
  for (const event of blockEvents) {
    if (event?.block_type !== 'ImageBlock' || !isRecord(event.attrs) || typeof event.attrs.src !== 'string') continue;
    const reference = readMarkdownImageReference(event.attrs.src);
    if (reference) usedIds.add(reference);
  }
  const allocate = (generate: () => string): string => {
    let id = generate();
    while (usedIds.has(id)) id = generate();
    usedIds.add(id);
    return id;
  };
  const nextBlockId = () => allocate(generateEditorBlockId);
  const buildRootBlock = (inner: ProseMirrorJsonNode): ProseMirrorJsonNode => ({
    type: 'rootBlock',
    attrs: { id: allocate(generateEditorRootBlockId) },
    content: [inner],
  });

  const rootBlocks: ProseMirrorJsonNode[] = [];
  const pendingLeadingAnnotations: MarkdownAnnotation[] = [];
  let chartOrdinal = 0;

  const buildEmptyBaseRootBlock = (): ProseMirrorJsonNode =>
    buildRootBlock({
      type: 'baseBlock',
      attrs: {
        id: nextBlockId(),
        blockType: 'base',
      },
      content: [],
    });

  // 首个正式块出现前收集到的文首 HTML 注释按原顺序绑定到第一个正式块，避免丢弃注释或中断导入。
  const appendRootBlock = (rootBlock: ProseMirrorJsonNode): void => {
    if (rootBlocks.length === 0 && pendingLeadingAnnotations.length > 0) {
      const existing = MarkdownAnnotationsSchema.parse(rootBlock.attrs?.annotations ?? []);
      rootBlock.attrs = {
        ...(rootBlock.attrs ?? {}),
        annotations: [...pendingLeadingAnnotations, ...existing],
      };
      pendingLeadingAnnotations.length = 0;
    }
    rootBlocks.push(rootBlock);
  };

  for (const [eventIndex, event] of blockEvents.entries()) {
    if (!event || typeof event.block_type !== 'string') continue;

    const blockTypeName = normalizeBlockTypeName(event.block_type);
    const image = admitMarkdownImageEvent(event);
    if (image) {
      appendRootBlock(buildRootBlock({
        type: 'imageBlock',
        attrs: { ...image, id: readMarkdownImageReference(image.src) ?? nextBlockId(), blockType: 'image' },
      }));
      continue;
    }
    const rawFallback = typeof event.raw_content_fallback === 'string'
      ? event.raw_content_fallback
      : null;

    if (blockTypeName === 'HtmlBlock') {
      if (rawFallback === null) throw new Error('HTML 块缺少源码。');
      appendRootBlock(buildRootBlock({
        type: 'htmlBlock',
        attrs: { id: nextBlockId(), blockType: 'html', source: rawFallback },
      }));
      continue;
    }

    if (blockTypeName === 'HtmlComment') {
      if (rawFallback && isMarkdownEmptyBlockAnnotationAnchorComment(rawFallback)) {
        appendRootBlock(buildEmptyBaseRootBlock());
        continue;
      }
      if (!rawFallback) {
        throw new Error('[MarkdownImport] HtmlComment 缺少原始内容');
      }
      const target = rootBlocks[rootBlocks.length - 1];
      if (!target) {
        pendingLeadingAnnotations.push(admitAnnotationComment(rawFallback, 0));
        continue;
      }
      const previousAnnotations = MarkdownAnnotationsSchema.parse(
        target.attrs?.annotations ?? []
      );
      const annotation = admitAnnotationComment(rawFallback, rootBlocks.length - 1);
      target.attrs = {
        ...(target.attrs ?? {}),
        annotations: [...previousAnnotations, annotation],
      };
      continue;
    }

    if (blockTypeName === 'TableBlock' && isRecord(event.attrs)) {
      const tableRows = buildTableRowsFromModel(event.attrs, nextBlockId);
      if (tableRows.length > 0) {
        appendRootBlock(
          buildRootBlock({
            type: 'table',
            attrs: {
              id: nextBlockId(),
              blockType: 'table',
              withHeaderRow: event.attrs.with_header_row === true
            },
            content: tableRows
          })
        );
        continue;
      }
    }

    if (blockTypeName === 'LatexBlock') {
      appendRootBlock(
        buildRootBlock({
          type: 'latexBlock',
          attrs: {
            id: nextBlockId(),
            blockType: 'latex',
            latexSource: rawFallback ?? ''
          }
        })
      );
      continue;
    }

    if (blockTypeName === 'HorizontalRuleBlock') {
      appendRootBlock(
        buildRootBlock({
          type: 'horizontalRuleBlock',
          attrs: {
            id: nextBlockId(),
            blockType: 'horizontalRule'
          }
        })
      );
      continue;
    }

    if (blockTypeName === 'CodeBlock' && isMarkdownChartFenceLanguage(event.language)) {
      chartOrdinal += 1;
      // 专属围栏在所有入口共用同一准入：无效则整体失败，不降级成普通代码，也不先提交其他块。
      const admission = admitMarkdownChartFenceBody(rawFallback ?? '');
      if (!admission.ok) {
        throw new MarkdownChartSpecInvalidError(admission.diagnostics, {
          chartOrdinal,
          blockIndex: eventIndex + 1,
        });
      }
      appendRootBlock(
        buildRootBlock({
          type: 'chartBlock',
          attrs: {
            id: nextBlockId(),
            blockType: 'chart',
            spec: admission.spec
          }
        })
      );
      continue;
    }

    if (blockTypeName === 'CodeBlock') {
      const codeContent: ProseMirrorJsonNode[] =
        rawFallback && rawFallback.length > 0 ? [{ type: 'text', text: rawFallback }] : [];
      appendRootBlock(
        buildRootBlock({
          type: 'codeBlock',
          attrs: {
            id: nextBlockId(),
            blockType: 'code',
            language: typeof event.language === 'string' ? event.language : ''
          },
          content: codeContent
        })
      );
      continue;
    }

    const inlineNodes = buildInlineNodes(nextBlockId, event.structured_content ?? null, rawFallback);

    if (blockTypeName === 'HeadingBlock') {
      const level = readNumber(event.level);
      appendRootBlock(
        buildRootBlock({
          type: 'headingBlock',
          attrs: {
            id: nextBlockId(),
            blockType: 'heading',
            level: level && level > 0 ? level : 1
          },
          content: inlineNodes
        })
      );
      continue;
    }

    if (blockTypeName === 'QuoteBlock') {
      appendRootBlock(
        buildRootBlock({
          type: 'quoteBlock',
          attrs: {
            id: nextBlockId(),
            blockType: 'quote'
          },
          content: inlineNodes
        })
      );
      continue;
    }

    if (blockTypeName === 'ListItemBlock') {
      const level = readNumber(event.list_level) ?? readNumber(event.level) ?? 0;
      appendRootBlock(
        buildRootBlock({
          type: 'listItemBlock',
          attrs: {
            id: nextBlockId(),
            blockType: 'listItem',
            listType: typeof event.list_type === 'string' ? event.list_type : 'bullet',
            level: Math.max(0, level),
            start: isRecord(event.attrs) ? readNumber(event.attrs.start) : null,
            marker: isRecord(event.attrs) && typeof event.attrs.marker === 'string' ? event.attrs.marker : null,
            separatorBefore: isRecord(event.attrs) && (event.attrs.separatorBefore === 'tight' || event.attrs.separatorBefore === 'loose') ? event.attrs.separatorBefore : null,
          },
          content: inlineNodes
        })
      );
      continue;
    }

    appendRootBlock(
      buildRootBlock({
        type: 'baseBlock',
        attrs: {
          id: nextBlockId(),
          blockType: 'base'
        },
        content: inlineNodes
      })
    );
  }

  // 整篇文档仅有注释时，复用空文档的空 baseBlock 承载批注，后续导出会自动补齐空块锚点并稳定往返。
  if (rootBlocks.length === 0 && pendingLeadingAnnotations.length > 0) {
    appendRootBlock(buildEmptyBaseRootBlock());
  }

  return rootBlocks.length > 0
    ? {
        type: 'doc',
        content: rootBlocks
      }
    : null;
}

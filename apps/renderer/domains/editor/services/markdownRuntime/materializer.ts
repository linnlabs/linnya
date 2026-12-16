import { isRecord as isPlainObject } from '@linnya/foundation';
import type { Node as ProseMirrorNode, Schema } from 'prosemirror-model'
import {
  admitMarkdownAnnotationComment,
  isMarkdownChartSpecInvalidError,
  isMarkdownEmptyBlockAnnotationAnchorComment,
  MarkdownAnnotationsSchema,
  admitMarkdownImageEvent,
  hydrateMarkdownImage,
  readMarkdownImageReference,
  type MarkdownAnnotation,
  type MarkdownImageAttrs,
} from '@app/schemas'

import {
  generateannotationId,
  generateBlockId,
  generateRootBlockId,
} from '../../../../shared/utils/idUtils'
import { admitChartBlockEvent, isChartBlockEvent } from './chartEvent'
import type { BlockEventLike, ContentFragmentLike } from './types'
import type { MarkdownInlineProjection } from './types'
import {
  buildInlineNodesFromProjection,
  structuredContentToInlineProjection,
} from './inlineProjection'

function normalizeBlockTypeName(blockType: string): string {
  return String(blockType || '').trim()
}



export interface TableRowsMaterializationOptions {
  hydrateProjection?: (projection: MarkdownInlineProjection) => MarkdownInlineProjection
  createCellContentAttrs?: () => Record<string, unknown> | undefined
}

export interface TableInlineProjectionGridModel {
  withHeaderRow: boolean
  alignments?: readonly unknown[]
  header: MarkdownInlineProjection[]
  rows: MarkdownInlineProjection[][]
}

export function buildTableRowsFromInlineProjectionGrid(
  model: TableInlineProjectionGridModel,
  schema: Schema,
  options: TableRowsMaterializationOptions = {}
): ProseMirrorNode[] | null {
  const rowType = schema.nodes.tableRow
  const headerCellType = schema.nodes.tableHeader
  const cellType = schema.nodes.tableCell
  const cellContentType = schema.nodes.tableCellContentBlock

  if (!rowType || !headerCellType || !cellType || !cellContentType) {
    return null
  }

  // GFM 表格不带列宽，物化出的单元格也不写列宽，交给共用表格呈现按内容排布；
  // 只有用户在编辑器里拖过的列才写 colwidth。这样待审投影、Markdown 导入与接受后的数据库版本宽度一致。
  const cellAttrs = (index: number) => {
    const align = model.alignments?.[index]
    return {
      colwidth: null,
      align: align === 'left' || align === 'center' || align === 'right' ? align : null,
    }
  }

  const buildCellContentBlock = (projection: MarkdownInlineProjection): ProseMirrorNode | null => {
    const finalProjection = options.hydrateProjection
      ? options.hydrateProjection(projection)
      : projection
    const inline = buildInlineNodesFromProjection(finalProjection, schema)

    try {
      return cellContentType.create(
        options.createCellContentAttrs?.() ?? { id: generateBlockId(), blockType: 'tableCellContent' },
        inline ?? undefined
      )
    } catch {
      try {
        return cellContentType.create({}, inline ?? undefined)
      } catch {
        return null
      }
    }
  }

  const rowNodes: ProseMirrorNode[] = []

  if (model.withHeaderRow && model.header.length > 0) {
    const headerCells: ProseMirrorNode[] = []
    for (const projection of model.header) {
      const contentBlock = buildCellContentBlock(projection)
      if (contentBlock) {
        headerCells.push(headerCellType.create(cellAttrs(headerCells.length), [contentBlock]))
      }
    }
    if (headerCells.length > 0) {
      rowNodes.push(rowType.create({}, headerCells))
    }
  }

  for (const row of model.rows) {
    const cells: ProseMirrorNode[] = []
    for (const projection of row) {
      const contentBlock = buildCellContentBlock(projection)
      if (contentBlock) {
        cells.push(cellType.create(cellAttrs(cells.length), [contentBlock]))
      }
    }

    if (cells.length > 0) {
      rowNodes.push(rowType.create({}, cells))
    }
  }

  return rowNodes.length > 0 ? rowNodes : null
}

export function buildTableRowsFromTableModel(
  model: Record<string, unknown>,
  schema: Schema,
  options: TableRowsMaterializationOptions = {}
): ProseMirrorNode[] | null {
  const projectionGrid: TableInlineProjectionGridModel = {
    withHeaderRow: model.with_header_row === true,
    alignments: Array.isArray(model.alignments) ? model.alignments : [],
    header: Array.isArray(model.header)
      ? model.header
          .filter(isPlainObject)
          .map((cell) =>
            structuredContentToInlineProjection(
              Array.isArray(cell.content) ? (cell.content as ContentFragmentLike[]) : null,
              null
            )
          )
      : [],
    rows: Array.isArray(model.rows)
      ? model.rows
          .filter(isPlainObject)
          .map((row) =>
            Array.isArray(row.cells)
              ? row.cells
                  .filter(isPlainObject)
                  .map((cell) =>
                    structuredContentToInlineProjection(
                      Array.isArray(cell.content) ? (cell.content as ContentFragmentLike[]) : null,
                      null
                    )
                  )
              : []
          )
      : [],
  }

  return buildTableRowsFromInlineProjectionGrid(projectionGrid, schema, options)
}

function buildRootBlock(inner: ProseMirrorNode, schema: Schema): ProseMirrorNode | null {
  const rootType = schema.nodes.rootBlock
  if (!rootType) {
    return null
  }

  try {
    return rootType.create({ id: generateRootBlockId() }, inner)
  } catch {
    return null
  }
}

function buildInlineNodesFromBlockEvent(
  event: BlockEventLike,
  schema: Schema,
  hydrateProjection?: (projection: MarkdownInlineProjection) => MarkdownInlineProjection
): ProseMirrorNode[] | null {
  const projection = structuredContentToInlineProjection(
    Array.isArray(event.structured_content)
      ? (event.structured_content as ContentFragmentLike[])
      : null,
    typeof event.raw_content_fallback === 'string' ? event.raw_content_fallback : null
  )
  const finalProjection = hydrateProjection ? hydrateProjection(projection) : projection

  return buildInlineNodesFromProjection(finalProjection, schema)
}

export interface BlockEventMaterializationOptions {
  readonly imageSources?: ReadonlyMap<string, MarkdownImageAttrs>
  readonly copyImages?: boolean
  /**
   * 可选的行内投影水合钩子（例如把源 Markdown 中的 `[@ref]` 转为正式 CitationNode）。
   * 同时作用于普通块与表格单元格，代码块与公式块不经过此钩子。
   */
  readonly hydrateProjection?: (projection: MarkdownInlineProjection) => MarkdownInlineProjection
  /**
   * 用户在看到诊断后显式选择“作为普通代码插入”：无效的 `linnya-chart` 围栏改存为 `json` 代码块。
   * 默认 false —— 无效专属围栏整体拒绝，不静默降级，也不保留专属语言的普通代码。
   */
  readonly invalidChartAsCode?: boolean
}

/** 用户显式降级后使用的代码语言；不是专属语言，因此可以通过保存闸门。 */
const INVALID_CHART_CODE_LANGUAGE = 'json'

export function blockEventsToDocJson(
  blockEvents: BlockEventLike[],
  schema: Schema,
  options: BlockEventMaterializationOptions = {}
): { type: 'doc'; content: unknown[] } | null {
  if (!Array.isArray(blockEvents) || blockEvents.length === 0) {
    return null
  }

  const rootBlocks: unknown[] = []
  const pendingLeadingAnnotations: MarkdownAnnotation[] = []
  let chartOrdinal = 0

  const buildEmptyBaseRootJson = (): Record<string, unknown> => {
    const baseBlockType = schema.nodes.baseBlock
    if (!baseBlockType) {
      throw new Error('[MarkdownImport] 当前 Schema 不支持空 BaseBlock 批注锚点')
    }
    const root = buildRootBlock(
      baseBlockType.create({ id: generateBlockId(), blockType: 'base' }),
      schema
    )
    if (!root) {
      throw new Error('[MarkdownImport] 无法创建空 BaseBlock 批注锚点')
    }
    return root.toJSON() as Record<string, unknown>
  }

  // 文首 HTML 注释在首个正式块就位时按原顺序挂到该块，与后端导入规则保持一致。
  const appendRootBlock = (rootJson: unknown): void => {
    if (rootBlocks.length === 0 && pendingLeadingAnnotations.length > 0 && isPlainObject(rootJson)) {
      const targetAttrs = isPlainObject(rootJson.attrs) ? rootJson.attrs : {}
      const existing = MarkdownAnnotationsSchema.parse(targetAttrs.annotations ?? [])
      rootJson.attrs = {
        ...targetAttrs,
        annotations: [...pendingLeadingAnnotations, ...existing],
      }
      pendingLeadingAnnotations.length = 0
    }
    rootBlocks.push(rootJson)
  }

  for (const [eventIndex, event] of blockEvents.entries()) {
    const typeName = normalizeBlockTypeName(event.block_type)
    const image = admitMarkdownImageEvent(event)
    if (image) {
      const id = readMarkdownImageReference(image.src)
      const attrs = hydrateMarkdownImage(image, id ? options.imageSources?.get(id) ?? null : null)
      const imageType = schema.nodes.imageBlock
      if (!imageType) throw new Error('[MarkdownImport] 当前 Schema 不支持图片')
      const root = buildRootBlock(imageType.create(options.copyImages ? { ...attrs, id: generateBlockId() } : attrs), schema)
      if (!root) throw new Error('[MarkdownImport] 无法创建图片根块')
      appendRootBlock(root.toJSON())
      continue
    }
    const rawFallback =
      typeof event.raw_content_fallback === 'string' ? event.raw_content_fallback : null

    if (typeName === 'HtmlBlock') {
      if (rawFallback === null) throw new Error('HTML 块缺少源码。')
      const node = schema.node('htmlBlock', { id: generateBlockId(), blockType: 'html', source: rawFallback })
      appendRootBlock(schema.node('rootBlock', { id: generateRootBlockId() }, node).toJSON())
      continue
    }

    if (typeName === 'HtmlComment') {
      if (rawFallback && isMarkdownEmptyBlockAnnotationAnchorComment(rawFallback)) {
        appendRootBlock(buildEmptyBaseRootJson())
        continue
      }
      if (!rawFallback) {
        throw new Error('[MarkdownImport] HtmlComment 缺少原始内容')
      }
      const annotation = admitMarkdownAnnotationComment(rawFallback, {
        id: generateannotationId(),
        author: 'User',
        timestamp: new Date().toISOString(),
        meta: { source: 'manual' },
      })
      const target = rootBlocks[rootBlocks.length - 1]
      if (!isPlainObject(target)) {
        pendingLeadingAnnotations.push(annotation)
        continue
      }
      const targetAttrs = isPlainObject(target.attrs) ? target.attrs : {}
      const previousAnnotations = MarkdownAnnotationsSchema.parse(targetAttrs.annotations ?? [])
      target.attrs = {
        ...targetAttrs,
        annotations: [...previousAnnotations, annotation],
      }
      continue
    }

    if (typeName === 'TableBlock') {
      const tableType = schema.nodes.table
      if (tableType && isPlainObject(event.attrs)) {
        const rows = buildTableRowsFromTableModel(event.attrs, schema, {
          hydrateProjection: options.hydrateProjection,
        })
        if (rows && rows.length > 0) {
          const tableNode = tableType.create(
            { id: generateBlockId(), blockType: 'table' },
            rows
          )
          const root = buildRootBlock(tableNode, schema)
          if (root) {
            appendRootBlock(root.toJSON())
            continue
          }
        }
      }
    }

    if (typeName === 'LatexBlock') {
      const latexType = schema.nodes.latexBlock
      if (!latexType) {
        throw new Error('[MarkdownImport] 当前 Schema 不支持 latexBlock，无法物化独立公式')
      }
      const latexNode = latexType.create({
        id: generateBlockId(),
        blockType: 'latex',
        latexSource: rawFallback ?? '',
      })
      const root = buildRootBlock(latexNode, schema)
      if (!root) {
        throw new Error('[MarkdownImport] 当前 Schema 不支持 rootBlock，无法物化独立公式')
      }
      appendRootBlock(root.toJSON())
      continue
    }

    if (typeName === 'HorizontalRuleBlock') {
      // 水平分割线是没有行内内容的原子块：它不经过下面的行内投影，
      // Schema 无法表达时也必须显式失败，不能降级成空段落。
      const hrType = schema.nodes.horizontalRuleBlock
      if (!hrType) {
        throw new Error('[MarkdownImport] 当前 Schema 不支持 horizontalRuleBlock，无法物化水平分割线')
      }
      const root = buildRootBlock(
        hrType.create({ id: generateBlockId(), blockType: 'horizontalRule' }),
        schema
      )
      if (!root) throw new Error('[MarkdownImport] 无法创建水平分割线根块')
      appendRootBlock(root.toJSON())
      continue
    }

    let codeLanguage = typeof event.language === 'string' ? event.language : ''
    if (isChartBlockEvent(event)) {
      chartOrdinal += 1
      const chartType = schema.nodes.chartBlock
      if (!chartType) {
        throw new Error('[MarkdownImport] 当前 Schema 不支持 chartBlock，无法物化 linnya-chart 围栏')
      }
      try {
        const spec = admitChartBlockEvent(event, { chartOrdinal, blockIndex: eventIndex + 1 })
        const root = buildRootBlock(
          chartType.create({ id: generateBlockId(), blockType: 'chart', spec }),
          schema
        )
        if (!root) throw new Error('[MarkdownImport] 无法创建图表根块')
        appendRootBlock(root.toJSON())
        continue
      } catch (error) {
        if (!options.invalidChartAsCode || !isMarkdownChartSpecInvalidError(error)) throw error
        codeLanguage = INVALID_CHART_CODE_LANGUAGE
      }
    }

    if (typeName === 'CodeBlock') {
      const codeType = schema.nodes.codeBlock
      if (codeType) {
        const codeNode = codeType.create(
          {
            id: generateBlockId(),
            blockType: 'code',
            language: codeLanguage,
          },
          rawFallback ? schema.text(rawFallback) : undefined
        )
        const root = buildRootBlock(codeNode, schema)
        if (root) {
          appendRootBlock(root.toJSON())
          continue
        }
      }
    }

    const inline = buildInlineNodesFromBlockEvent(event, schema, options.hydrateProjection)

    if (typeName === 'HeadingBlock') {
      const headingType = schema.nodes.headingBlock
      if (headingType) {
        const node = headingType.create(
          {
            id: generateBlockId(),
            blockType: 'heading',
            level: typeof event.level === 'number' && event.level > 0 ? event.level : 1,
          },
          inline ?? undefined
        )
        const root = buildRootBlock(node, schema)
        if (root) {
          appendRootBlock(root.toJSON())
          continue
        }
      }
    }

    if (typeName === 'QuoteBlock') {
      const quoteType = schema.nodes.quoteBlock
      if (quoteType) {
        const node = quoteType.create(
          { id: generateBlockId(), blockType: 'quote' },
          inline ?? undefined
        )
        const root = buildRootBlock(node, schema)
        if (root) {
          appendRootBlock(root.toJSON())
          continue
        }
      }
    }

    if (typeName === 'ListItemBlock') {
      const listItemType = schema.nodes.listItemBlock
      if (listItemType) {
        const listType = typeof event.list_type === 'string' ? event.list_type : 'bullet'
        const attrs = isPlainObject(event.attrs) ? event.attrs : {}
        const candidate = attrs.start
        const start = listType === 'ordered' && typeof candidate === 'number' &&
          Number.isInteger(candidate) && candidate >= 0 ? candidate : null
        const node = listItemType.create(
          {
            id: generateBlockId(),
            blockType: 'listItem',
            listType,
            level:
              typeof event.list_level === 'number'
                ? event.list_level
                : typeof event.level === 'number'
                  ? event.level
                  : 0,
            start,
            marker: typeof attrs.marker === 'string' ? attrs.marker : null,
            separatorBefore: attrs.separatorBefore === 'tight' || attrs.separatorBefore === 'loose' ? attrs.separatorBefore : null,
          },
          inline ?? undefined
        )
        const root = buildRootBlock(node, schema)
        if (root) {
          appendRootBlock(root.toJSON())
          continue
        }
      }
    }

    const baseType = schema.nodes.baseBlock
    if (baseType) {
      const node = baseType.create(
        { id: generateBlockId(), blockType: 'base' },
        inline ?? undefined
      )
      const root = buildRootBlock(node, schema)
      if (root) {
        appendRootBlock(root.toJSON())
      }
    }
  }

  if (rootBlocks.length === 0 && pendingLeadingAnnotations.length > 0) {
    appendRootBlock(buildEmptyBaseRootJson())
  }

  return rootBlocks.length > 0 ? { type: 'doc', content: rootBlocks } : null
}

export function blockEventToRootBlockNode(
  blockEvent: BlockEventLike,
  schema: Schema,
  options: BlockEventMaterializationOptions = {}
): ProseMirrorNode | null {
  const docJson = blockEventsToDocJson([blockEvent], schema, options)
  const rootBlockJson = Array.isArray(docJson?.content) ? docJson.content[0] : null

  if (!rootBlockJson) {
    return null
  }

  try {
    return schema.nodeFromJSON(rootBlockJson as Record<string, unknown>)
  } catch {
    return null
  }
}

/**
 * 把一批块事件一次物化成 rootBlock 节点：整体成功或整体失败。
 *
 * 粘贴等入口需要“要么全部落地、要么什么都不改”：这里的图表序号与块位置覆盖整批输入，
 * 无效图表的诊断因此能准确指向用户贴入内容里的第几个图表。
 */
export function blockEventsToRootBlockNodes(
  blockEvents: BlockEventLike[],
  schema: Schema,
  options: BlockEventMaterializationOptions = {}
): ProseMirrorNode[] {
  const docJson = blockEventsToDocJson(blockEvents, schema, options)
  const rootBlocks = Array.isArray(docJson?.content) ? docJson.content : []
  return rootBlocks.map(rootBlock => {
    const node = schema.nodeFromJSON(rootBlock)
    node.check()
    return node
  })
}

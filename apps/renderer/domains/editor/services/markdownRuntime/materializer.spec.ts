import { Schema } from 'prosemirror-model'
import { describe, expect, it } from 'vitest'

import { workspaceMarkdownSchemaLite } from 'src/domains/markdown'
import {
  blockEventToRootBlockNode,
  blockEventsToDocJson,
  blockEventsToRootBlockNodes,
  buildTableRowsFromTableModel,
  hydrateMarkdownInlineProjectionCitations,
} from './index'

/** 能表达段落、但没有 horizontalRuleBlock 的最小 Schema。 */
const schemaWithoutHorizontalRule = new Schema({
  nodes: {
    doc: { content: 'rootBlock+' },
    rootBlock: { content: 'baseBlock', attrs: { id: { default: '' } } },
    baseBlock: {
      content: 'inline*',
      attrs: { id: { default: '' }, blockType: { default: 'base' } },
    },
    text: { group: 'inline' },
  },
})

function withoutIds(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutIds)
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([key]) => key !== 'id')
        .map(([key, entry]) => [key, withoutIds(entry)])
    )
  }
  return value
}

describe('markdownRuntime materializer', () => {
  it('folds HTML comments into the preceding root block annotations', () => {
    const docJson = blockEventsToDocJson(
      [
        { block_type: 'BaseBlock', raw_content_fallback: '正文' },
        { block_type: 'HtmlComment', raw_content_fallback: '<!-- 需要补充依据 -->' },
      ],
      workspaceMarkdownSchemaLite
    )

    const root = docJson?.content[0] as {
      attrs?: { annotations?: Array<Record<string, unknown>> }
    }
    expect(docJson?.content).toHaveLength(1)
    expect(root.attrs?.annotations).toEqual([
      expect.objectContaining({
        id: expect.stringMatching(/^annotation-[0-9a-f]{8}$/i),
        content: '需要补充依据',
        author: 'User',
        state: 'confirmed',
      }),
    ])
  })

  it('binds leading HTML comments to the first formal block and imports comment-only input into an empty baseBlock', () => {
    const withBlock = blockEventsToDocJson(
      [
        { block_type: 'HtmlComment', raw_content_fallback: '<!-- 文件头注释 -->' },
        { block_type: 'HeadingBlock', level: 1, raw_content_fallback: '标题' },
        { block_type: 'HtmlComment', raw_content_fallback: '<!-- 标题后批注 -->' },
      ],
      workspaceMarkdownSchemaLite
    )
    const firstRoot = withBlock?.content[0] as {
      content?: Array<{ type?: string }>
      attrs?: { annotations?: Array<{ content?: string }> }
    }
    expect(withBlock?.content).toHaveLength(1)
    expect(firstRoot.content?.[0]?.type).toBe('headingBlock')
    expect(firstRoot.attrs?.annotations?.map(item => item.content)).toEqual([
      '文件头注释',
      '标题后批注',
    ])

    const commentOnly = blockEventsToDocJson(
      [{ block_type: 'HtmlComment', raw_content_fallback: '<!-- 仅注释 -->' }],
      workspaceMarkdownSchemaLite
    )
    const emptyRoot = commentOnly?.content[0] as {
      content?: Array<{ type?: string; content?: unknown[] }>
      attrs?: { annotations?: Array<{ content?: string }> }
    }
    expect(commentOnly?.content).toHaveLength(1)
    expect(emptyRoot.content?.[0]?.type).toBe('baseBlock')
    expect(emptyRoot.content?.[0]?.content ?? []).toEqual([])
    expect(emptyRoot.attrs?.annotations?.map(item => item.content)).toEqual(['仅注释'])

    expect(() =>
      blockEventsToDocJson(
        [{ block_type: 'HtmlComment', raw_content_fallback: '<!-- linnya-annotation:v1\n{bad}\n-->' }],
        workspaceMarkdownSchemaLite
      )
    ).toThrow('canonical JSON 无效')
  })

  it('materializes an empty annotation anchor as its own root block', () => {
    const docJson = blockEventsToDocJson(
      [
        {
          block_type: 'HtmlComment',
          raw_content_fallback: '<!-- linnya-annotation-anchor:v1 empty-block -->',
        },
        { block_type: 'HtmlComment', raw_content_fallback: '<!-- 空块批注 -->' },
      ],
      workspaceMarkdownSchemaLite
    )

    const root = docJson?.content[0] as {
      content?: Array<{ type?: string; content?: unknown[] }>
      attrs?: { annotations?: Array<Record<string, unknown>> }
    }
    expect(docJson?.content).toHaveLength(1)
    expect(root.content?.[0]).toMatchObject({ type: 'baseBlock' })
    expect(root.content?.[0]?.content ?? []).toEqual([])
    expect(root.attrs?.annotations?.[0]).toMatchObject({ content: '空块批注' })
  })

  it('materializes hardBreak and inlineLatex through the shared fragment interpreter', () => {
    const docJson = blockEventsToDocJson(
      [
        {
          block_type: 'BaseBlock',
          structured_content: [
            { type: 'text', text: '第一行', marks: [{ type: 'bold' }] },
            { type: 'hardBreak', marks: [{ type: 'bold' }] },
            { type: 'inlineLatex', attrs: { latexSource: 'x+y' } },
          ],
        },
      ],
      workspaceMarkdownSchemaLite
    )

    const content =
      (
        (docJson?.content?.[0] as { content?: Array<{ content?: unknown[] }> })?.content?.[0] as {
          content?: unknown[]
        }
      )?.content ?? []

    expect(content).toEqual([
      { type: 'text', text: '第一行', marks: [{ type: 'bold' }] },
      { type: 'hardBreak', marks: [{ type: 'bold' }] },
      expect.objectContaining({
        type: 'inlineLatex',
        attrs: expect.objectContaining({
          latexSource: 'x+y',
        }),
      }),
    ])
  })

  it('reuses the same fragment interpreter for table cell content', () => {
    const docJson = blockEventsToDocJson(
      [
        {
          block_type: 'TableBlock',
          attrs: {
            with_header_row: true,
            header: [
              {
                content: [
                  { type: 'text', text: '表头', marks: [{ type: 'bold' }] },
                  { type: 'hardBreak' },
                  { type: 'text', text: '删除线', marks: [{ type: 'strike' }] },
                  { type: 'inlineLatex', attrs: { latexSource: 'a/b' } },
                ],
              },
            ],
            rows: [],
          },
        },
      ],
      workspaceMarkdownSchemaLite
    )

    const headerContent =
      (
        (docJson?.content?.[0] as { content?: Array<{ content?: unknown[] }> })?.content?.[0] as {
          content?: Array<{ content?: Array<{ content?: Array<{ content?: unknown[] }> }> }>
        }
      )?.content?.[0]?.content?.[0]?.content?.[0]?.content ?? []

    expect(headerContent).toEqual([
      { type: 'text', text: '表头', marks: [{ type: 'bold' }] },
      { type: 'hardBreak' },
      { type: 'text', text: '删除线', marks: [{ type: 'strike' }] },
      expect.objectContaining({
        type: 'inlineLatex',
        attrs: expect.objectContaining({
          latexSource: 'a/b',
        }),
      }),
    ])

    expect(() => workspaceMarkdownSchemaLite.nodeFromJSON(docJson as never)).not.toThrow()
  })

  it('GFM 表格物化后不写列宽、保留列对齐，与接受后的数据库版本一样按内容自动排布', () => {
    const rows = buildTableRowsFromTableModel(
      {
        with_header_row: true,
        alignments: ['left', 'right'],
        header: [
          { content: [{ type: 'text', text: '名称', marks: [] }] },
          { content: [{ type: 'text', text: '金额', marks: [] }] },
        ],
        rows: [
          {
            cells: [
              { content: [{ type: 'text', text: '桌面端', marks: [] }] },
              { content: [{ type: 'text', text: '1,200', marks: [] }] },
            ],
          },
        ],
      },
      workspaceMarkdownSchemaLite
    )

    const cells = (rows ?? []).flatMap(row => {
      const rowCells: Array<{ colwidth: unknown; align: unknown }> = []
      row.forEach(cell => rowCells.push({ colwidth: cell.attrs.colwidth, align: cell.attrs.align }))
      return rowCells
    })
    expect(cells).toEqual([
      { colwidth: null, align: 'left' },
      { colwidth: null, align: 'right' },
      { colwidth: null, align: 'left' },
      { colwidth: null, align: 'right' },
    ])
  })

  it('allows callers to hydrate table cell projection before node materialization', () => {
    const rows = buildTableRowsFromTableModel(
      {
        with_header_row: true,
        header: [{ content: [{ type: 'text', text: '表头', marks: [] }] }],
        rows: [],
      },
      workspaceMarkdownSchemaLite,
      {
        hydrateProjection: projection => ({
          ...projection,
          fragments: projection.fragments.flatMap(fragment =>
            fragment.type !== 'text'
              ? [fragment]
              : [
                  {
                    type: 'citationNode' as const,
                    attrs: {
                      sourceId: 'doc-1',
                      sourceType: 'knowledge_base',
                      citationId: 'c1',
                      ref: 'abc123',
                      title: 'Ref',
                      snippet: 'Snippet',
                      kbId: 'kb',
                      blockId: 'block-1',
                    },
                    citation: {
                      sourceId: 'doc-1',
                      sourceType: 'knowledge_base' as const,
                      ref: 'abc123',
                      title: 'Ref',
                      snippet: 'Snippet',
                      kbId: 'kb',
                      blockId: 'block-1',
                    },
                    marks: fragment.marks,
                    textRepresentation: '[@abc123]',
                  },
                ]
          ),
        }),
      }
    )

    expect(rows).not.toBeNull()
    const headerContent = rows?.[0]?.firstChild?.firstChild?.content?.toJSON() ?? []
    expect(headerContent).toEqual([
      {
        type: 'citationNode',
        attrs: expect.objectContaining({
          sourceId: 'doc-1',
          sourceType: 'knowledge_base',
          citationId: 'c1',
          blockId: 'block-1',
        }),
      },
    ])
  })

  describe('horizontal rule', () => {
    it('materializes HorizontalRuleBlock as rootBlock -> horizontalRuleBlock in both the document and single-block paths', () => {
      const docJson = blockEventsToDocJson(
        [
          { block_type: 'BaseBlock', raw_content_fallback: '前文' },
          { block_type: 'HorizontalRuleBlock' },
          { block_type: 'BaseBlock', raw_content_fallback: '后文' },
        ],
        workspaceMarkdownSchemaLite
      )

      const roots = (docJson?.content ?? []) as Array<{
        type: string
        content?: Array<{ type: string; attrs?: Record<string, unknown>; content?: unknown[] }>
      }>
      expect(roots.map(root => [root.type, root.content?.[0]?.type])).toEqual([
        ['rootBlock', 'baseBlock'],
        ['rootBlock', 'horizontalRuleBlock'],
        ['rootBlock', 'baseBlock'],
      ])
      expect(roots[1]?.content).toHaveLength(1)
      expect(roots[1]?.content?.[0]).toMatchObject({
        type: 'horizontalRuleBlock',
        attrs: { blockType: 'horizontalRule' },
      })
      expect(roots[1]?.content?.[0]?.content).toBeUndefined()

      const single = blockEventToRootBlockNode(
        { block_type: 'HorizontalRuleBlock' },
        workspaceMarkdownSchemaLite
      )
      expect(single?.type.name).toBe('rootBlock')
      expect(single?.firstChild?.type.name).toBe('horizontalRuleBlock')
      expect(single?.textContent).toBe('')
      // 同一个事件在两条路径得到同一份结构，只有块身份不同。
      expect(withoutIds(single?.toJSON())).toEqual(withoutIds(roots[1]))

      const batch = blockEventsToRootBlockNodes(
        [{ block_type: 'HorizontalRuleBlock' }],
        workspaceMarkdownSchemaLite
      )
      expect(batch).toHaveLength(1)
      expect(withoutIds(batch[0]?.toJSON())).toEqual(withoutIds(roots[1]))
    })

    it('fails explicitly instead of degrading to an empty paragraph when the schema has no horizontalRuleBlock', () => {
      const event = { block_type: 'HorizontalRuleBlock' }

      expect(() => blockEventsToDocJson([event], schemaWithoutHorizontalRule)).toThrow('水平分割线')
      expect(() => blockEventToRootBlockNode(event, schemaWithoutHorizontalRule)).toThrow('水平分割线')
      expect(() => blockEventsToRootBlockNodes([event], schemaWithoutHorizontalRule)).toThrow('水平分割线')
    })
  })

  describe('citation projection hydration', () => {
    it('merges split text fragments before hydrating citations across paragraphs and tables while skipping code', () => {
      let nextId = 1
      const hydration = {
        iz8bq6: {
          sourceType: 'web' as const,
          url: 'https://example.com/tides',
          title: '海岸年鉴',
          snippet: '来源摘要',
          authors: ['Alice'],
        },
      }
      const docJson = blockEventsToDocJson(
        [
          {
            block_type: 'BaseBlock',
            structured_content: [
              { type: 'text', text: '来源 ' },
              { type: 'text', text: '[' },
              { type: 'text', text: '@iz8bq6' },
              { type: 'text', text: ']' },
              { type: 'text', text: ' 与代码 ' },
              { type: 'text', text: '[@iz8bq6]', marks: [{ type: 'code' }] },
            ],
          },
          {
            block_type: 'TableBlock',
            attrs: {
              with_header_row: true,
              alignments: ['left'],
              header: [{ content: [{ type: 'text', text: '记录' }] }],
              rows: [
                {
                  cells: [
                    {
                      content: [
                        { type: 'text', text: '[' },
                        { type: 'text', text: '@iz8bq6' },
                        { type: 'text', text: ']' },
                      ],
                    },
                  ],
                },
              ],
            },
          },
          {
            block_type: 'CodeBlock',
            language: 'markdown',
            raw_content_fallback: '[@iz8bq6]',
          },
        ],
        workspaceMarkdownSchemaLite,
        {
          hydrateProjection: projection =>
            hydrateMarkdownInlineProjectionCitations(projection, hydration, {
              generateCitationId: () => `cit-${nextId++}`,
            }),
        }
      )

      const doc = workspaceMarkdownSchemaLite.nodeFromJSON(docJson)
      doc.check()
      const citations: Array<Record<string, unknown>> = []
      doc.descendants(node => {
        if (node.type.name === 'citationNode') citations.push({ ...node.attrs })
      })
      expect(citations).toHaveLength(2)
      expect(citations[0]).toMatchObject({
        citationId: 'cit-1',
        ref: 'iz8bq6',
        sourceType: 'web',
        url: 'https://example.com/tides',
        title: '海岸年鉴',
        authors: ['Alice'],
      })
      expect(citations[1]).toMatchObject({ citationId: 'cit-2', ref: 'iz8bq6' })
    })
  })
})

import { EditorState } from '@tiptap/pm/state'
import { describe, expect, it, vi } from 'vitest'
import { parseMarkdownToBlocksInNode, workspaceMarkdownSchemaLite } from 'src/domains/markdown'
import { blockEventsToRootBlockNodes, blockEventToRootBlockNode } from '../../services/markdownRuntime'

const mocks = vi.hoisted(() => ({
  parseMarkdownToBlocksByStreaming: vi.fn(),
}))

vi.mock('../../../../shared/services/markdownService', () => ({
  parseMarkdownToBlocksByStreaming: mocks.parseMarkdownToBlocksByStreaming,
}))

import { plainTextMarkdownHandler } from './PlainTextMarkdownHandler'

describe('blockEventToRootBlockNode', () => {
  it('materializes hardBreak and inlineLatex through markdownRuntime', () => {
    const node = blockEventToRootBlockNode(
      {
        block_type: 'BaseBlock',
        structured_content: [
          {
            type: 'text',
            text: '第一行',
            marks: [{ type: 'bold' }],
          },
          {
            type: 'hardBreak',
            marks: [],
          },
          {
            type: 'inlineLatex',
            attrs: { latexSource: 'x+y' },
          },
        ],
        raw_content_fallback: '第一行\n$x+y$',
      },
      workspaceMarkdownSchemaLite
    )

    expect(node?.toJSON()).toEqual({
      type: 'rootBlock',
      attrs: expect.objectContaining({ id: expect.any(String) }),
      content: [
        {
          type: 'baseBlock',
          attrs: expect.objectContaining({ id: expect.any(String), blockType: 'base' }),
          content: [
            { type: 'text', text: '第一行', marks: [{ type: 'bold' }] },
            { type: 'hardBreak' },
            expect.objectContaining({
              type: 'inlineLatex',
              attrs: expect.objectContaining({
                latexSource: 'x+y',
              }),
            }),
          ],
        },
      ],
    })
  })
})

describe('plainTextMarkdownHandler with real WASM parser', () => {
  it('detects nested list, tilde fence, and blockquote fenced code on paste and materializes blocks', async () => {
    const nestedMarkdown = [
      '1. 外',
      '   - 内',
      '     ```ts',
      '     const a = {',
      '       b,',
      '     };',
      '     ```',
      '2. 外二',
    ].join('\n')

    const makeClipboardEvent = (text: string) => ({
      clipboardData: {
        types: ['text/plain'],
        getData: (type: string) => (type === 'text/plain' ? text : ''),
      },
      preventDefault: vi.fn(),
    })

    const editorState = EditorState.create({ schema: workspaceMarkdownSchemaLite })

    expect(plainTextMarkdownHandler.canHandle(makeClipboardEvent(nestedMarkdown), editorState)).toBe(true)
    expect(plainTextMarkdownHandler.canHandle(makeClipboardEvent('~~~sh\necho hi\n~~~'), editorState)).toBe(true)

    const events = await parseMarkdownToBlocksInNode(nestedMarkdown)
    const nodes = blockEventsToRootBlockNodes(events, workspaceMarkdownSchemaLite)
    expect(
      nodes.map(root => {
        const inner = root.firstChild
        return {
          type: inner?.type.name,
          language: inner?.attrs.language,
          level: inner?.attrs.level,
          start: inner?.attrs.start,
          text: inner?.textContent,
        }
      })
    ).toEqual([
      { type: 'listItemBlock', language: undefined, level: 0, start: 1, text: '外' },
      { type: 'listItemBlock', language: undefined, level: 1, start: null, text: '内' },
      { type: 'codeBlock', language: 'ts', level: undefined, start: undefined, text: 'const a = {\n  b,\n};' },
      { type: 'listItemBlock', language: undefined, level: 0, start: 2, text: '外二' },
    ])
  })
})

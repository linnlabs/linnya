// @vitest-environment jsdom
import { Editor, Extension, Node } from '@tiptap/core'
import Document from '@tiptap/extension-document'
import StarterKit from '@tiptap/starter-kit'
import { createPinia, setActivePinia } from 'pinia'
import { ref, shallowRef } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/*
 * 真实的 tiptap 编辑器、StreamingMarkdown 插件、queueProcessor、流式处理器与写作控制器；
 * 只把网络（generateTextStream）和 WASM 解析换成脚本：每个分片解析成一段正文。
 */
const mocks = vi.hoisted(() => ({
  /** 字符串是一个正文分片，'reset' 是一次撤回。 */
  script: [],
}))

vi.mock('@tiptap/vue-3', () => ({ VueNodeViewRenderer: vi.fn(() => vi.fn()) }))
vi.mock('@app/model-inference', () => ({
  determineModelId: () => 'scripted-model',
  // 同一轮同步发出全部回调：最坏的到达顺序，撤回紧跟在还没解析完的分片后面。
  generateTextStream: async (_payload, callbacks) => {
    callbacks.onOpen?.()
    for (const step of mocks.script) {
      if (step === 'reset') callbacks.onTextReset?.()
      else callbacks.onTextChunk?.(step)
    }
    callbacks.onStreamEnd?.()
  },
}))
vi.mock('../features/AiWriting/config/contextConfig', () => ({
  getWritingStructuredContext: async () => ({ context_before: '', context_after: '' }),
}))
vi.mock('../../../shared/services/markdownService', () => ({
  initializeNewStreamingParser: async () => ({}),
  processChunkWithStreamingParser: async (text) => [{
    block_type: 'BaseBlock',
    structured_content: [{ type: 'text', text, marks: [] }],
    raw_content_fallback: text,
  }],
  finalizeStreamingParsing: async () => [],
}))
vi.mock('../features/RenderVirtualization', () => ({
  positionTextSelectionWithHandshake: async () => ({ ok: true }),
}))

import { BaseBlock } from '../blocks/BaseBlock'
import { StreamingMarkdown, STREAMING_PLUGIN_KEY } from '../extensions/clipboard/markdown/StreamingMarkdown'
import { createRootBlock } from '../extensions/core/commands/InsertCommands'
import { SchemaProviderExtension } from '../extensions/core/SchemaProviderExtension'
import { useStreamingHandlers } from './useStreamingHandlers'
import { useAiWritingController } from './useAiWritingController'

const TestRootBlock = Node.create({
  name: 'rootBlock',
  content: 'baseBlock',
  addAttributes() {
    return { id: { default: null } }
  },
  parseHTML() {
    return [{ tag: 'div[data-root-block]' }]
  },
  renderHTML() {
    return ['div', { 'data-root-block': '' }, 0]
  },
})

// 产品里 createRootBlock 由核心命令扩展注册；这里只注册这一条，保持同一实现。
const TestRootBlockCommands = Extension.create({
  name: 'testRootBlockCommands',
  addCommands() {
    return { createRootBlock }
  },
})

const editors = []

function root(id, text) {
  return {
    type: 'rootBlock',
    attrs: { id },
    content: [{ type: 'baseBlock', attrs: { id: `${id}-block` }, ...(text ? { content: [{ type: 'text', text }] } : {}) }],
  }
}

/** tiptap 在下一轮事件循环才触发 create，块结构信息（SchemaProvider）那时才登记；产品里写作总在这之后。 */
async function createEditor(content) {
  const editor = new Editor({
    extensions: [
      Document.extend({ content: 'rootBlock+' }),
      StarterKit.configure({ document: false, trailingNode: false, codeBlock: false }),
      TestRootBlock,
      BaseBlock,
      SchemaProviderExtension,
      StreamingMarkdown,
      TestRootBlockCommands,
    ],
    content: { type: 'doc', content },
  })
  editors.push(editor)
  await new Promise(resolve => editor.on('create', () => resolve()))
  return editor
}

function blockTexts(editor) {
  const texts = []
  editor.state.doc.forEach(node => texts.push(node.textContent))
  return texts
}

async function write(editor, triggerPos, script) {
  mocks.script = script
  const editorRef = shallowRef(editor)
  const { handlers, initializeParser } = useStreamingHandlers(editorRef, { wasmStreamingParser: null, aiError: ref(null) })
  const { handleAiPromptSubmit } = useAiWritingController({
    editor: editorRef,
    uiStore: { aiPromptTriggerPos: triggerPos, hideAiPrompt: vi.fn() },
    handlers,
    initializeParser,
    message: key => key,
  })
  await handleAiPromptSubmit({ prompt: '写一段' })
  // 流式写入在后台排队处理，等插件回到空闲即全部落定。
  await vi.waitFor(() => expect(STREAMING_PLUGIN_KEY.getState(editor.state)?.isActiveStream).toBe(false))
}

beforeEach(() => setActivePinia(createPinia()))
afterEach(() => editors.splice(0).forEach(editor => editor.destroy()))

describe('AI 写作遇到模型重试撤回正文', () => {
  it('在空块里写：作废的段落被撤回，重试后的内容仍填进原来的空块，后文不受影响', async () => {
    const editor = await createEditor([root('empty'), root('after', '后文')])

    await write(editor, 2, ['作废的段落', '作废的第二段', 'reset', '重试的段落', '第二段'])

    expect(blockTexts(editor)).toEqual(['重试的段落', '第二段', '后文'])
    expect(editor.state.doc.firstChild?.attrs['id']).toBe('empty')
  })

  it('在有内容的块后面写：撤回只去掉作废的块，原文保留', async () => {
    const editor = await createEditor([root('before', '前文')])

    await write(editor, 4, ['作废的段落', 'reset', '重试的段落'])

    expect(blockTexts(editor)).toEqual(['前文', '重试的段落'])
  })

  it('撤回后再写下的内容与作废内容相同也只出现一次', async () => {
    const editor = await createEditor([root('before', '前文')])

    await write(editor, 4, ['同一句', 'reset', '同一句'])

    expect(blockTexts(editor)).toEqual(['前文', '同一句'])
  })
})

// @vitest-environment jsdom
import { Editor, Extension, Node } from '@tiptap/core'
import Document from '@tiptap/extension-document'
import StarterKit from '@tiptap/starter-kit'
import { createPinia, setActivePinia } from 'pinia'
import { ref, shallowRef } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PromptKeys } from '@app/schemas'
import { OneShotGenerationError } from '@app/model-inference'
import { useNotificationStore } from '@/app/notification'
import { useAiSettingsStore } from '@/shared/stores/aiSettings'
import { openAiWritingPrompt } from '../features/AiWriting/orchestration/openAiWritingPrompt'

/*
 * 真实的 tiptap 编辑器、StreamingMarkdown 插件、queueProcessor、流式处理器、aiSettings store 与写作控制器；
 * 只把网络（streamOneShot）和 WASM 解析换成脚本：每个分片解析成一段正文。
 */
const mocks = vi.hoisted(() => ({
  /** 字符串是一个正文分片，'reset' 是一次撤回。 */
  script: [],
  /** 非空时让 streamOneShot 抛出该错误，验证失败后的清理与自动补全恢复。 */
  failure: null,
  /** 自定义一次 streamOneShot 执行体（用于模拟尚未结束的写作）。 */
  customStream: null,
  /** 记录写作流执行期间看到的 isProgrammaticallyDisabled 值。 */
  disabledDuringStream: null,
  /** 记录最近一次 streamOneShot 收到的调用参数。 */
  lastCall: null,
  context: { context_before: '上文内容', context_after: '下文内容' },
}))

vi.mock('@tiptap/vue-3', () => ({ VueNodeViewRenderer: vi.fn(() => vi.fn()) }))
vi.mock('@app/model-inference', async importOriginal => {
  const actual = await importOriginal()
  return {
    ...actual,
    // 同一轮同步发出全部回调：最坏的到达顺序，撤回紧跟在还没解析完的分片后面。
    streamOneShot: async (purpose, input, options) => {
      mocks.lastCall = { purpose, input, options }
      mocks.disabledDuringStream = useAiSettingsStore().isProgrammaticallyDisabled
      if (mocks.customStream) {
        return await mocks.customStream(purpose, input, options)
      }
      if (mocks.failure) {
        throw mocks.failure
      }
      let finalText = ''
      for (const step of mocks.script) {
        if (step === 'reset') {
          finalText = ''
          options?.onReset?.()
        } else {
          finalText += step
          options?.onDelta?.(step)
        }
      }
      return finalText
    },
  }
})
vi.mock('../features/AiWriting/config/contextConfig', () => ({
  getWritingStructuredContext: async () => mocks.context,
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

async function write(editor, triggerPos, script, failure = null) {
  mocks.script = script
  mocks.failure = failure
  mocks.disabledDuringStream = null
  mocks.lastCall = null
  const editorRef = shallowRef(editor)
  const aiError = ref(null)
  const { handlers, initializeParser } = useStreamingHandlers(editorRef, { wasmStreamingParser: null, aiError })
  const { handleAiPromptSubmit } = useAiWritingController({
    editor: editorRef,
    uiStore: { aiPromptTriggerPos: triggerPos, hideAiPrompt: vi.fn() },
    handlers,
    initializeParser,
    message: key => key,
  })
  await handleAiPromptSubmit({ prompt: '写一段' })
  await vi.waitFor(() => expect(STREAMING_PLUGIN_KEY.getState(editor.state)?.isActiveStream).toBe(false))
  return { aiError }
}

beforeEach(() => {
  setActivePinia(createPinia())
  mocks.customStream = null
  mocks.context = { context_before: '上文内容', context_after: '下文内容' }
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})
afterEach(() => {
  editors.splice(0).forEach(editor => editor.destroy())
  vi.restoreAllMocks()
})

describe('AI 写作遇到模型重试撤回正文', () => {
  it('在空块里写：作废的段落被撤回，重试后的内容仍填进原来的空块，后文不受影响', async () => {
    const editor = await createEditor([root('empty'), root('after', '后文')])

    await write(editor, 2, ['作废的段落', '作废的第二段', 'reset', '重试的段落', '第二段'])

    expect(mocks.lastCall?.purpose).toBe(PromptKeys.WRITING)
    expect(mocks.lastCall?.input).toEqual({
      instruction: '写一段',
      contextBefore: '上文内容',
      contextAfter: '下文内容',
    })
    expect(mocks.disabledDuringStream).toBe(true)
    expect(useAiSettingsStore().isProgrammaticallyDisabled).toBe(false)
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

  it('写作失败后恢复自动补全、退出生成态；无可用模型时通过通知展示明确提示', async () => {
    const editor = await createEditor([root('before', '前文')])
    const aiSettings = useAiSettingsStore()
    const notifications = useNotificationStore()

    const modelUnavailable = new OneShotGenerationError('暂无可用模型，请先在设置中添加或配置模型。', {
      kind: 'model_unavailable',
      code: 'one_shot.model_not_configured',
      purpose: PromptKeys.WRITING,
    })

    const { aiError } = await write(editor, 4, [], modelUnavailable)

    expect(mocks.disabledDuringStream).toBe(true)
    expect(aiSettings.isProgrammaticallyDisabled).toBe(false)
    expect(STREAMING_PLUGIN_KEY.getState(editor.state)?.isActiveStream).toBe(false)
    expect(aiError.value).toEqual({
      message: '暂无可用模型，请先在设置中添加或配置模型。',
      code: 'one_shot.model_not_configured',
    })
    expect(notifications.visible.at(-1)?.message).toBe('暂无可用模型，请先在设置中添加或配置模型。')
    expect(notifications.visible.at(-1)?.type).toBe('error')

    // 其他失败同样提示原因，不展示技术文字，并恢复自动补全
    await write(editor, 4, [], new OneShotGenerationError('upstream 429: raw body', {
      kind: 'provider',
      code: 'provider_quota_exhausted',
      purpose: PromptKeys.WRITING,
    }))
    expect(notifications.visible.at(-1)?.message).toBe('模型额度不足，AI 生成未完成。请检查额度或更换模型。')
    await write(editor, 4, [], new Error('provider failed'))
    expect(notifications.visible.at(-1)?.message).toBe('AI 生成失败，请稍后重试。')
    expect(mocks.disabledDuringStream).toBe(true)
    expect(aiSettings.isProgrammaticallyDisabled).toBe(false)
  })

  it('写作进行中从任何入口都不能再打开输入条，结束后恢复', async () => {
    const editor = await createEditor([root('before', '前文')])
    const notifications = useNotificationStore()
    const uiStore = { showAiPrompt: vi.fn() }
    const request = { position: { top: 0 }, targetBlockId: 'before', triggerPos: 4 }
    let finish
    mocks.customStream = () => new Promise(resolve => { finish = resolve })

    const writing = write(editor, 4, [])
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'))
    openAiWritingPrompt(uiStore, request)
    expect(uiStore.showAiPrompt).not.toHaveBeenCalled()
    expect(notifications.visible.at(-1)?.message).toBe('AI 正在写作，完成后才能再次发起。')

    finish('写完了')
    await writing
    openAiWritingPrompt(uiStore, request)
    expect(uiStore.showAiPrompt).toHaveBeenCalledWith(request)
    expect(blockTexts(editor)).toEqual(['前文', '写完了'])
  })
})

// @vitest-environment jsdom
import { Editor, Extension, Node } from '@tiptap/core'
import Document from '@tiptap/extension-document'
import StarterKit from '@tiptap/starter-kit'
import { Plugin, TextSelection } from '@tiptap/pm/state'
import { createPinia, setActivePinia } from 'pinia'
import { ref, shallowRef } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PromptKeys } from '@app/schemas'
import { OneShotGenerationError } from '@app/model-inference'
import { useNotificationStore } from '@/app/notification'
import { useAiSettingsStore } from '@/shared/stores/aiSettings'
import { openAiWritingPrompt } from '../features/AiWriting/orchestration/openAiWritingPrompt'

/*
 * 真实的 tiptap 编辑器（含真实撤销/重做历史）、真实 Rust WASM StreamingParser（经 markdownService）、
 * StreamingMarkdown 插件、queueProcessor、流式处理器、步骤记录会话、aiSettings store 与写作控制器；
 * 只把网络（streamOneShot）换成脚本，方便在分片之间注入并发手工编辑与撤回事件。
 */
const mocks = vi.hoisted(() => ({
  /** 字符串是一个正文分片，'reset' 是一次撤回，函数是在该时间点同步/异步执行的钩子（如模拟用户并发打字）。 */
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
vi.mock('parser-wasm', async () => {
  const { createRequire } = await import('node:module')
  const req = createRequire(import.meta.url)
  const wasm = req('../../../../../packages/parser-wasm/pkg-node/parser_wasm.js')
  return {
    default: async () => undefined,
    parse_markdown: wasm.parse_markdown,
    StreamingParser: wasm.StreamingParser,
  }
})
vi.mock('@app/model-inference', async importOriginal => {
  const actual = await importOriginal()
  return {
    ...actual,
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
        if (typeof step === 'function') {
          await step({ onDelta: options?.onDelta, onReset: options?.onReset })
        } else if (step === 'reset') {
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
    return {
      id: { default: null },
      tag: { default: null },
    }
  },
  parseHTML() {
    return [{ tag: 'div[data-root-block]' }]
  },
  renderHTML() {
    return ['div', { 'data-root-block': '' }, 0]
  },
})

// 模拟真实编辑器里类似 UniqueIds 的 appendTransaction 插件：新插入的 rootBlock 自动补齐 tag，
// 用来验证同步窗口归属能同时覆盖插件追加事务，撤回时不会把插件追加步骤漏掉。
let autoTagSeq = 0
const AutoTagAppendedPlugin = Extension.create({
  name: 'autoTagAppendedPlugin',
  addProseMirrorPlugins() {
    return [
      new Plugin({
        appendTransaction(transactions, _oldState, newState) {
          if (!transactions.some(tr => tr.docChanged)) return null
          let tr = null
          newState.doc.forEach((node, pos) => {
            if (node.type.name === 'rootBlock' && !node.attrs.tag) {
              tr = (tr ?? newState.tr).setNodeMarkup(pos, undefined, {
                ...node.attrs,
                tag: `auto-${++autoTagSeq}`,
              })
            }
          })
          return tr ? tr.setMeta('addToHistory', false) : null
        },
      }),
    ]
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
    attrs: { id, tag: `init-${id}` },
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
      AutoTagAppendedPlugin,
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

/** 查找文本在文档中的绝对起始位置（用于模拟用户把光标放到某段文字里打字）。 */
function findTextPos(editor, needle) {
  let found = -1
  editor.state.doc.descendants((node, pos) => {
    if (found !== -1 || !node.isText || !node.text) return
    const index = node.text.indexOf(needle)
    if (index !== -1) found = pos + index
  })
  if (found === -1) throw new Error(`未在文档中找到文本: ${needle}`)
  return found
}

/** 模拟用户在指定文档位置插入一段文字，并将选区光标留在刚打完的文字末尾。 */
function userInsertTextAt(editor, pos, text) {
  const tr = editor.state.tr.insertText(text, pos)
  tr.setSelection(TextSelection.create(tr.doc, pos + text.length))
  editor.view.dispatch(tr)
}

/** 模拟用户在第 index 个 rootBlock 之前插入一个新的用户段落（类似在上方回车新起一段）。 */
function userInsertParagraphBeforeBlock(editor, blockIndex, id, text) {
  let insertPos = 0
  let current = 0
  editor.state.doc.forEach((node, offset) => {
    if (current < blockIndex) {
      insertPos = offset + node.nodeSize
    }
    current += 1
  })
  const node = editor.schema.nodeFromJSON({
    type: 'rootBlock',
    attrs: { id },
    content: [{ type: 'baseBlock', attrs: { id: `${id}-block` }, content: [{ type: 'text', text }] }],
  })
  const tr = editor.state.tr.insert(insertPos, node)
  // 光标放到新插入段落的文字末尾。
  tr.setSelection(TextSelection.create(tr.doc, insertPos + 2 + text.length))
  editor.view.dispatch(tr)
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
  if (!editor.isDestroyed) {
    await vi.waitFor(() => expect(STREAMING_PLUGIN_KEY.getState(editor.state)?.isActiveStream).toBe(false))
  }
  return { aiError }
}

beforeEach(() => {
  setActivePinia(createPinia())
  autoTagSeq = 0
  mocks.customStream = null
  mocks.context = { context_before: '上文内容', context_after: '下文内容' }
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})
afterEach(() => {
  editors.splice(0).forEach(editor => {
    if (!editor.isDestroyed) editor.destroy()
  })
  vi.restoreAllMocks()
})

describe('AI 写作遇到模型重试撤回正文与并发编辑', () => {
  it('在空块里写：作废的段落被撤回，重试后的内容仍填进原来的空块，后文不受影响', async () => {
    const editor = await createEditor([root('empty'), root('after', '后文')])

    // 真实 WASM 解析器以空行切分段落，末尾一段在 finalize 时落地。
    await write(editor, 2, ['作废的段落\n\n作废的第二段\n\n', 'reset', '重试的段落\n\n第二段'])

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

  it('在有内容的块后面写：撤回只去掉作废的块，原文保留；相同文字也只出现一次', async () => {
    const editor = await createEditor([root('before', '前文')])

    await write(editor, 4, ['作废的段落\n\n', 'reset', '重试的段落'])
    expect(blockTexts(editor)).toEqual(['前文', '重试的段落'])

    const editor2 = await createEditor([root('before', '前文')])
    await write(editor2, 4, ['同一句\n\n', 'reset', '同一句'])
    expect(blockTexts(editor2)).toEqual(['前文', '同一句'])
  })

  it('最后一个增量是 "<" 时也能完整写入文档末尾', async () => {
    const editor = await createEditor([root('before', '前文')])

    await write(editor, 4, ['条件满足 x ', '<'])

    expect(blockTexts(editor)).toEqual(['前文', '条件满足 x <'])
  })

  it('写作时用户在上方和下方打字后发生重试：两处手工修改都保留，光标留在用户打字处', async () => {
    const editor = await createEditor([
      root('above', '上方原文'),
      root('anchor', '触发段落'),
      root('below', '下方原文'),
    ])

    const triggerPos = findTextPos(editor, '触发段落') + 2
    let selectionAfterReset = -1
    let expectedCursorAfterReset = -1

    await write(editor, triggerPos, [
      '作废的第一段\n\n',
      async () => {
        // 等待第一段作废正文真正写入文档后再由用户并发编辑
        await vi.waitFor(() => expect(blockTexts(editor)).toContain('作废的第一段'))
        // 1) 用户在上方打字
        const aboveEnd = findTextPos(editor, '上方原文') + '上方原文'.length
        userInsertTextAt(editor, aboveEnd, '（上）')
        // 2) 用户在下方打字，并把光标停在刚打完的文字末尾
        const belowEnd = findTextPos(editor, '下方原文') + '下方原文'.length
        userInsertTextAt(editor, belowEnd, '（下）')
      },
      'reset',
      async () => {
        await vi.waitFor(() => expect(blockTexts(editor)).not.toContain('作废的第一段'))
        selectionAfterReset = editor.state.selection.from
        expectedCursorAfterReset = findTextPos(editor, '下方原文（下）') + '下方原文（下）'.length
      },
      '重试第一段\n\n重试第二段',
    ])

    // 撤回事务设置了 mirror，光标应精确停留在用户刚打完的“（下）”末尾。
    expect(selectionAfterReset).toBe(expectedCursorAfterReset)
    expect(blockTexts(editor)).toEqual([
      '上方原文（上）',
      '触发段落',
      '重试第一段',
      '重试第二段',
      '下方原文（下）',
    ])
  })

  it('用户在 AI 写出的段落里打字后发生重试：作废段落与其中的修改一起丢弃，其余内容不受影响', async () => {
    const editor = await createEditor([
      root('above', '前文'),
      root('below', '后文'),
    ])

    const triggerPos = findTextPos(editor, '前文') + 1

    await write(editor, triggerPos, [
      '作废的AI段落\n\n',
      async () => {
        await vi.waitFor(() => expect(blockTexts(editor)).toContain('作废的AI段落'))
        // 用户在 AI 刚写出的作废段落内部插字，同时在后文里正常修改
        const insideAiPos = findTextPos(editor, '作废的AI段落') + 3
        userInsertTextAt(editor, insideAiPos, '【用户改AI】')
        const belowEnd = findTextPos(editor, '后文') + '后文'.length
        userInsertTextAt(editor, belowEnd, '（保留）')
      },
      'reset',
      '正式重试段落',
    ])

    expect(blockTexts(editor)).toEqual(['前文', '正式重试段落', '后文（保留）'])

    // 空块原地填充路径：用户在 AI 填入空块的作废文字内部打字后重试，作废文字与其中编辑一起清掉，重试仍填回原空块
    const emptyEditor = await createEditor([root('empty'), root('after', '后文')])
    await write(emptyEditor, 2, [
      '空块作废正文\n\n',
      async () => {
        await vi.waitFor(() => expect(blockTexts(emptyEditor)).toContain('空块作废正文'))
        const insidePos = findTextPos(emptyEditor, '空块作废正文') + 2
        userInsertTextAt(emptyEditor, insidePos, '【插字】')
      },
      'reset',
      '空块重试正文',
    ])
    expect(blockTexts(emptyEditor)).toEqual(['空块重试正文', '后文'])
    expect(emptyEditor.state.doc.firstChild?.attrs['id']).toBe('empty')
  })

  it('写作途中用户在上方插入新段落：插件映射插入位置，后续分片顺序仍正确，且空块首片路径不退化', async () => {
    // 1) 在有内容块后流式写作：第一段落地后用户在上方插入新段落，第二段必须紧跟第一段之后
    const editor = await createEditor([
      root('top', '顶部段落'),
      root('anchor', '锚点段落'),
      root('tail', '尾部段落'),
    ])

    const triggerPos = findTextPos(editor, '锚点段落') + 2

    await write(editor, triggerPos, [
      'AI第一段\n\n',
      async () => {
        await vi.waitFor(() => expect(blockTexts(editor)).toContain('AI第一段'))
        userInsertParagraphBeforeBlock(editor, 1, 'user-inserted', '用户在上方插入的长段落内容，用来大幅推动后续文档偏移量')
      },
      'AI第二段\n\nAI第三段',
    ])

    expect(blockTexts(editor)).toEqual([
      '顶部段落',
      '用户在上方插入的长段落内容，用来大幅推动后续文档偏移量',
      '锚点段落',
      'AI第一段',
      'AI第二段',
      'AI第三段',
      '尾部段落',
    ])

    // 2) 在空块里写作：第一段尚未落地时用户先在上方插入新段落，随后发生重试，首片仍准确填进原空块
    const emptyEditor = await createEditor([
      root('top', '顶部段落'),
      root('empty'),
      root('tail', '尾部段落'),
    ])
    // 空块位于第二个 rootBlock 内
    const emptyBlockTriggerPos = emptyEditor.state.doc.firstChild.nodeSize + 2

    await write(emptyEditor, emptyBlockTriggerPos, [
      async () => {
        userInsertParagraphBeforeBlock(emptyEditor, 1, 'user-before-empty', '空块上方的新段落')
      },
      '作废首段\n\n作废次段\n\n',
      async () => {
        await vi.waitFor(() => expect(blockTexts(emptyEditor)).toContain('作废首段'))
      },
      'reset',
      '重试首段\n\n重试次段',
    ])

    expect(blockTexts(emptyEditor)).toEqual([
      '顶部段落',
      '空块上方的新段落',
      '重试首段',
      '重试次段',
      '尾部段落',
    ])
    // 原空块保留其 rootBlock 身份，由重试首段原地填充
    expect(emptyEditor.state.doc.child(2).attrs['id']).toBe('empty')
  })

  it('撤回后撤销/重做符合预期：用户手工修改可正常撤销重做，作废 AI 正文不出现在历史栈里', async () => {
    const editor = await createEditor([
      root('above', '前文'),
      root('anchor', '锚点'),
    ])

    // 写作前先做一次手工修改，验证它不受撤回影响
    const aboveEnd = findTextPos(editor, '前文') + '前文'.length
    userInsertTextAt(editor, aboveEnd, '一')

    const triggerPos = findTextPos(editor, '锚点') + 1

    await write(editor, triggerPos, [
      '作废正文\n\n',
      async () => {
        await vi.waitFor(() => expect(blockTexts(editor)).toContain('作废正文'))
        // 写作期间用户再做一次手工修改
        const pos = findTextPos(editor, '前文一') + '前文一'.length
        userInsertTextAt(editor, pos, '二')
      },
      'reset',
      '最终正文',
    ])

    expect(blockTexts(editor)).toEqual(['前文一二', '锚点', '最终正文'])

    // 撤销 1：撤销最终 AI 正文（不会恢复“作废正文”）
    expect(editor.commands.undo()).toBe(true)
    expect(blockTexts(editor)).toEqual(['前文一二', '锚点'])

    // 撤销 2：撤销写作期间的手工修改“二”
    expect(editor.commands.undo()).toBe(true)
    expect(blockTexts(editor)).toEqual(['前文一', '锚点'])

    // 撤销 3：撤销写作前的手工修改“一”
    expect(editor.commands.undo()).toBe(true)
    expect(blockTexts(editor)).toEqual(['前文', '锚点'])

    // 重做 1、2、3：依次恢复“一”、“二”、“最终正文”，全程不出现“作废正文”
    expect(editor.commands.redo()).toBe(true)
    expect(blockTexts(editor)).toEqual(['前文一', '锚点'])
    expect(editor.commands.redo()).toBe(true)
    expect(blockTexts(editor)).toEqual(['前文一二', '锚点'])
    expect(editor.commands.redo()).toBe(true)
    expect(blockTexts(editor)).toEqual(['前文一二', '锚点', '最终正文'])
  })

  it('写作失败与编辑器销毁都会停止记录，不报错也不泄漏监听', async () => {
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

    // 写作进行中销毁编辑器，随后收到撤回与结束都不会抛错
    const destroyEditor = await createEditor([root('before', '前文')])
    let resume
    mocks.customStream = async (_purpose, _input, options) => {
      options?.onDelta?.('半段\n\n')
      await new Promise(resolve => { resume = resolve })
      options?.onReset?.()
      return '重试内容'
    }
    const pending = write(destroyEditor, 4, [])
    await vi.waitFor(() => expect(resume).toBeTypeOf('function'))
    destroyEditor.destroy()
    resume()
    await expect(pending).resolves.toBeDefined()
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

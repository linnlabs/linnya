// @vitest-environment jsdom
import { Editor, Extension, Node } from '@tiptap/core'
import Document from '@tiptap/extension-document'
import StarterKit from '@tiptap/starter-kit'
import { joinBackward } from 'prosemirror-commands'
import { TextSelection } from '@tiptap/pm/state'
import { createPinia, setActivePinia } from 'pinia'
import { shallowRef } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PromptKeys } from '@app/schemas'
import { OneShotGenerationError } from '@app/model-inference'
import { useNotificationStore } from '@/app/notification'
import { useAiSettingsStore } from '@/shared/stores/aiSettings'
import { openAiWritingPrompt } from '../features/AiWriting/orchestration/openAiWritingPrompt'

// 使用真实编辑器、历史插件与 WASM。只控制网络交付的时机，以便在两次交付之间编辑正文。
const mocks = vi.hoisted(() => ({
  script: [],
  disabledDuringStream: null,
  lastCall: null,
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
      let finalText = ''
      for (const step of mocks.script) {
        if (typeof step === 'function') await step()
        else if (step instanceof Error) throw step
        else {
          finalText += step
          options.onDelta(step)
        }
      }
      return finalText
    },
  }
})
vi.mock('../features/AiWriting/config/contextConfig', () => ({
  getWritingStructuredContext: async () => ({ context_before: '上文内容', context_after: '下文内容' }),
}))
import { BaseBlock } from '../blocks/BaseBlock'
import { StreamingMarkdown, STREAMING_PLUGIN_KEY } from '../extensions/clipboard/markdown/StreamingMarkdown'
import { createRootBlock } from '../extensions/core/commands/InsertCommands'
import { SchemaProviderExtension } from '../extensions/core/SchemaProviderExtension'
import { useAiWritingController } from './useAiWritingController'

const TestRootBlock = Node.create({
  name: 'rootBlock',
  content: 'baseBlock',
  addAttributes() {
    return {
      id: { default: null },
    }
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
  // 编辑器把半秒内的相邻改动并成一步撤销；用户读完再改，间隔超过半秒。
  tr.setTime(tr.time + 1000)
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

async function write(editor, triggerPos, script) {
  editor.commands.setTextSelection(triggerPos)
  mocks.script = script
  const { handleAiPromptSubmit } = useAiWritingController({
    editor: shallowRef(editor),
    uiStore: { aiPromptTriggerPos: triggerPos, hideAiPrompt: vi.fn() },
  })
  await handleAiPromptSubmit({ prompt: '写一段' })
  if (!editor.isDestroyed) expect(STREAMING_PLUGIN_KEY.getState(editor.state)?.isActiveStream).toBe(false)
}

beforeEach(() => {
  setActivePinia(createPinia())
})
afterEach(() => {
  editors.splice(0).forEach(editor => {
    if (!editor.isDestroyed) editor.destroy()
  })
  vi.restoreAllMocks()
})

describe('AI 写作流式插入与并发编辑', () => {
  it('首段填充原空块，尾段插在后文之前，写作时暂停自动补全', async () => {
    const editor = await createEditor([root('empty'), root('after', '后文')])
    await write(editor, 2, ['首段\n\n', '第二段'])

    expect(mocks.lastCall?.purpose).toBe(PromptKeys.WRITING)
    expect(mocks.lastCall?.input).toEqual({
      instruction: '写一段',
      contextBefore: '上文内容',
      contextAfter: '下文内容',
    })
    expect(mocks.disabledDuringStream).toBe(true)
    expect(useAiSettingsStore().isProgrammaticallyDisabled).toBe(false)
    expect(blockTexts(editor)).toEqual(['首段', '第二段', '后文'])
    expect(editor.state.doc.firstChild?.attrs['id']).toBe('empty')
  })

  it('写作期间未动光标时，光标跟随新段落并在结束后停在生成内容末尾', async () => {
    const editor = await createEditor([root('before', '前文')])
    await write(editor, 4, ['甲\n\n', '乙'])

    expect(blockTexts(editor)).toEqual(['前文', '甲', '乙'])
    expect(editor.state.selection.empty).toBe(true)
    expect(editor.state.selection.head).toBe(findTextPos(editor, '乙') + '乙'.length)
  })

  it('生成内容后面还有正文时，光标停在生成内容末尾而不是下一段开头', async () => {
    const editor = await createEditor([root('before', '前文'), root('tail', '后文')])
    await write(editor, 4, ['甲\n\n', '乙'])

    expect(blockTexts(editor)).toEqual(['前文', '甲', '乙', '后文'])
    expect(editor.state.selection.head).toBe(findTextPos(editor, '乙') + '乙'.length)
  })

  it('在首段前文打字后，后续段落插入与结束都不改选区，继续输入落在用户位置', async () => {
    const editor = await createEditor([root('before', '前文'), root('tail', '后文')])
    let userSelection = { from: 0, to: 0 }
    await write(editor, findTextPos(editor, '前文') + 2, [
      'AI第一段\n\n',
      async () => {
        await vi.waitFor(() => expect(blockTexts(editor)).toEqual(['前文', 'AI第一段', '后文']))
        userInsertTextAt(editor, findTextPos(editor, '前文') + 1, '手写')
        userSelection = { from: editor.state.selection.from, to: editor.state.selection.to }
      },
      'AI第二段',
    ])

    expect(blockTexts(editor)).toEqual(['前手写文', 'AI第一段', 'AI第二段', '后文'])
    expect(editor.state.selection.from).toBe(userSelection.from)
    expect(editor.state.selection.to).toBe(userSelection.to)

    editor.view.dispatch(editor.state.tr.insertText('续写'))
    expect(blockTexts(editor)).toEqual(['前手写续写文', 'AI第一段', 'AI第二段', '后文'])
  })

  it('在刚生成的段落里打字后，后续段落插入与结束都不改选区，继续输入落在用户位置', async () => {
    const editor = await createEditor([root('empty'), root('tail', '后文')])
    let userSelection = { from: 0, to: 0 }
    await write(editor, 2, [
      '生成\n\n',
      async () => {
        await vi.waitFor(() => expect(blockTexts(editor)).toEqual(['生成', '后文']))
        userInsertTextAt(editor, findTextPos(editor, '生成') + 2, '手写')
        userSelection = { from: editor.state.selection.from, to: editor.state.selection.to }
      },
      '第二段',
    ])

    expect(blockTexts(editor)).toEqual(['生成手写', '第二段', '后文'])
    expect(editor.state.selection.from).toBe(userSelection.from)
    expect(editor.state.selection.to).toBe(userSelection.to)

    editor.view.dispatch(editor.state.tr.insertText('续写'))
    expect(blockTexts(editor)).toEqual(['生成手写续写', '第二段', '后文'])
  })

  it('首片前用户填入原空块，保留手写正文并在其后插入', async () => {
    const editor = await createEditor([root('empty'), root('tail', '后文')])
    await write(editor, 2, [() => userInsertTextAt(editor, 2, '手写'), 'AI'])
    expect(blockTexts(editor)).toEqual(['手写', 'AI', '后文'])
    expect(editor.commands.undo()).toBe(true)
    expect(blockTexts(editor)).toEqual(['手写', '后文'])
    expect(editor.commands.undo()).toBe(true)
    expect(blockTexts(editor)).toEqual(['', '后文'])
  })

  it('首片前在后文开头退格合并到原空块，保留后文并在其后插入', async () => {
    const editor = await createEditor([root('empty'), root('tail', '后文')])
    await write(editor, 2, [() => {
      editor.commands.setTextSelection(findTextPos(editor, '后文'))
      joinBackward(editor.state, editor.view.dispatch)
    }, 'AI'])
    expect(blockTexts(editor)).toEqual(['后文', 'AI'])
  })

  it('首片前删除首块，映射到位置零的正文插入文首', async () => {
    const editor = await createEditor([root('empty'), root('tail', '后文')])
    await write(editor, 2, [() => {
      editor.view.dispatch(editor.state.tr.delete(0, editor.state.doc.firstChild.nodeSize))
    }, 'AI'])
    expect(blockTexts(editor)).toEqual(['AI', '后文'])
  })

  it('最后一个增量是 "<" 时也能完整写入文档末尾', async () => {
    const editor = await createEditor([root('before', '前文')])

    await write(editor, 4, ['条件满足 x ', '<'])

    expect(blockTexts(editor)).toEqual(['前文', '条件满足 x <'])
  })

  it('断流时保留已写段落、段内手工编辑和解析中的尾段，提示一次原因并可分别撤销重做', async () => {
    const editor = await createEditor([root('empty'), root('tail', '后文')])
    const notifications = useNotificationStore()
    const show = vi.spyOn(notifications, 'show')
    await write(editor, 2, [
      '首段\n\n',
      async () => {
        await vi.waitFor(() => expect(blockTexts(editor)).toEqual(['首段', '后文']))
        userInsertTextAt(editor, findTextPos(editor, '首段') + 2, '手写')
      },
      '未完的尾段',
      new OneShotGenerationError('socket closed', {
        kind: 'transport', code: 'one_shot.stream_interrupted', purpose: PromptKeys.WRITING,
      }),
    ])
    expect(blockTexts(editor)).toEqual(['首段手写', '未完的尾段', '后文'])
    expect(show).toHaveBeenCalledTimes(1)
    expect(notifications.visible[0]?.message).toContain('连接中断')
    expect(useAiSettingsStore().isProgrammaticallyDisabled).toBe(false)
    for (const expected of [['首段手写', '后文'], ['首段', '后文'], ['', '后文']]) {
      expect(editor.commands.undo()).toBe(true)
      expect(blockTexts(editor)).toEqual(expected)
    }
    for (const expected of [['首段', '后文'], ['首段手写', '后文'], ['首段手写', '未完的尾段', '后文']]) {
      expect(editor.commands.redo()).toBe(true)
      expect(blockTexts(editor)).toEqual(expected)
    }
  })

  it('连续快速写入的段落合并为一步撤销', async () => {
    const editor = await createEditor([root('before', '前文')])
    await write(editor, 4, ['甲\n\n', '乙\n\n', '丙\n\n', '丁'])
    expect(blockTexts(editor)).toEqual(['前文', '甲', '乙', '丙', '丁'])
    expect(editor.commands.undo()).toBe(true)
    expect(blockTexts(editor)).toEqual(['前文'])
  })

  it('生成结束后立刻在生成段落里打字，手写内容可以单独撤销', async () => {
    const editor = await createEditor([root('empty'), root('tail', '后文')])
    await write(editor, 2, ['生成'])
    editor.view.dispatch(editor.state.tr.insertText('手写', findTextPos(editor, '生成') + 2))
    expect(editor.commands.undo()).toBe(true)
    expect(blockTexts(editor)).toEqual(['生成', '后文'])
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

    // 2) 在空块里写作：第一段尚未落地时用户先在上方插入新段落，首片仍准确填进原空块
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
      '首段\n\n次段',
    ])
    expect(blockTexts(emptyEditor)).toEqual(['顶部段落', '空块上方的新段落', '首段', '次段', '尾部段落'])
    expect(emptyEditor.state.doc.child(2).attrs['id']).toBe('empty')
  })

  it('未交付正文就失败时保留原文，显示本地化原因且恢复自动补全', async () => {
    const editor = await createEditor([root('before', '前文')])
    const notifications = useNotificationStore()
    await write(editor, 4, [new OneShotGenerationError('upstream 429: raw body', {
      kind: 'provider', code: 'provider_quota_exhausted', purpose: PromptKeys.WRITING,
    })])
    expect(blockTexts(editor)).toEqual(['前文'])
    expect(notifications.visible.at(-1)?.message).toBe('模型额度不足，AI 生成未完成。请检查额度或更换模型。')
    expect(useAiSettingsStore().isProgrammaticallyDisabled).toBe(false)
  })

  it('写作中销毁编辑器仍释放解析器并恢复自动补全，下一篇文档不混入旧尾段', async () => {
    const editor = await createEditor([root('before', '前文')])
    await write(editor, 4, ['未完成', () => editor.destroy()])
    expect(useAiSettingsStore().isProgrammaticallyDisabled).toBe(false)
    const next = await createEditor([root('next', '新文档')])
    await write(next, 4, ['新内容'])
    expect(blockTexts(next)).toEqual(['新文档', '新内容'])
  })

  it('写作中阻止重复打开输入条，结束后恢复', async () => {
    const editor = await createEditor([root('before', '前文')])
    const notifications = useNotificationStore()
    const uiStore = { showAiPrompt: vi.fn() }
    const request = { position: { top: 0 }, targetBlockId: 'before', triggerPos: 4 }
    await write(editor, 4, [() => openAiWritingPrompt(uiStore, request), '写完了'])
    expect(uiStore.showAiPrompt).not.toHaveBeenCalled()
    expect(notifications.visible.at(-1)?.message).toBe('AI 正在写作，完成后才能再次发起。')
    openAiWritingPrompt(uiStore, request)
    expect(uiStore.showAiPrompt).toHaveBeenCalledWith(request)
    expect(blockTexts(editor)).toEqual(['前文', '写完了'])
  })
})

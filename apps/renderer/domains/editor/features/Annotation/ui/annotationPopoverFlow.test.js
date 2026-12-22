// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EditorState } from 'prosemirror-state'
import { workspaceMarkdownSchemaLite } from 'src/domains/markdown'
import { effectScope, nextTick, reactive, shallowRef } from 'vue'

import { confirmCreatingAnnotation, startCreatingAnnotation } from '../commands/AnnoCreateCommands'
import { deleteAnnotation } from '../commands/AnnoDeleteCommands'
import { requestAnnotation } from '../commands/AnnoRequestCommands'
import { settlePendingAnnotations } from '../commands/AnnoSettleCommands'
import { startEditingAnnotation } from '../commands/AnnoStateCommands'
import { readAnnotationsFromDocument } from '../functions/annotationDocumentState'
import { useAnnotationStore } from '../useAnnotationStore'
import { useAnnotationPresentation } from './useAnnotationPresentation'

/**
 * 窄窗格里的批注卡片：从“窗格宽度变化”到“卡片开关、草稿去留、写回文档”的整条链路。
 *
 * 中文说明：用真实的批注 store、创建/编辑/删除命令和摆法状态；只把浏览器布局（窗格宽度、
 * 正文右边界、ResizeObserver、动画帧）换成可控的假实现。
 */

const CONTENT_RIGHT = 600
// 正文右边界 600、窗格 1200 时列宽 230：需要 600 + 32 + 6 + 230 + 16 = 884，回切再加 24。
const NARROW_PANE = 700
const WIDE_PANE = 1200

let frameQueue = []
let resizeCallbacks = []

beforeEach(() => {
  frameQueue = []
  resizeCallbacks = []
  vi.stubGlobal('requestAnimationFrame', (callback) => {
    frameQueue.push(callback)
    return frameQueue.length
  })
  vi.stubGlobal('cancelAnimationFrame', () => undefined)
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback) {
      this.targets = []
      resizeCallbacks.push((width) => callback(this.targets.map(target => ({ target, contentRect: { width } }))))
    }
    observe(target) { this.targets.push(target) }
    disconnect() { this.targets = [] }
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
  document.body.replaceChildren()
})

function flushFrames() {
  while (frameQueue.length > 0) {
    const frames = frameQueue
    frameQueue = []
    for (const frame of frames) frame(0)
  }
}

function createEditor() {
  const rootBlock = (id, text) => ({
    type: 'rootBlock',
    attrs: { id, annotations: [] },
    content: [{ type: 'baseBlock', attrs: { id: `${id}-body`, blockType: 'base' }, content: [{ type: 'text', text }] }],
  })
  let state = EditorState.create({
    schema: workspaceMarkdownSchemaLite,
    doc: workspaceMarkdownSchemaLite.nodeFromJSON({
      type: 'doc',
      content: [rootBlock('root-1', '北段铺装破损'), rootBlock('root-2', '南段照明偏暗')],
    }),
  })
  const listeners = new Set()
  const dom = document.createElement('div')
  const firstRootBlock = document.createElement('div')
  firstRootBlock.className = 'root-block'
  firstRootBlock.getBoundingClientRect = () => ({ right: CONTENT_RIGHT })
  dom.append(firstRootBlock)
  return {
    isDestroyed: false,
    schema: workspaceMarkdownSchemaLite,
    get state() { return state },
    view: {
      dom,
      dispatch(transaction) {
        state = state.apply(transaction)
        for (const listener of listeners) listener({ transaction })
      },
    },
    on(event, listener) { if (event === 'transaction') listeners.add(listener) },
    off(event, listener) { if (event === 'transaction') listeners.delete(listener) },
  }
}

function setup() {
  const editor = createEditor()
  const store = reactive(useAnnotationStore({ editor }))
  store.initialize()

  const pane = document.createElement('div')
  let paneWidth = NARROW_PANE
  Object.defineProperty(pane, 'clientWidth', { get: () => paneWidth })
  pane.getBoundingClientRect = () => ({ left: 0 })
  const panelPositionManager = {
    calculateInitialPositionCSS: () => ({ top: '0px', left: '0px' }),
    handleOverlapsOnly: async () => false,
    invalidateLayoutCacheForAnnotation: () => undefined,
    recalculateAllPositions: async () => false,
    getLayoutViewportElement: () => pane,
  }

  const editorRef = shallowRef(editor)
  const scope = effectScope()
  const presentation = scope.run(() => useAnnotationPresentation({
    editor: editorRef,
    annotationStore: shallowRef(store),
    layoutManager: shallowRef(panelPositionManager),
  }))
  // 开始监听窗格要等 Editor 挂进文档后的下一帧，和真实界面一样先走完这一帧。
  flushFrames()

  async function resizePane(width) {
    paneWidth = width
    for (const notify of resizeCallbacks) notify(width)
    flushFrames()
    await nextTick()
  }

  async function writeAnnotation(blockId, content) {
    await startCreatingAnnotation({ blockId, annotationStore: store, panelPositionManager })
    return confirmCreatingAnnotation({ blockId, content, annotationStore: store, panelPositionManager })
  }

  return { editor, editorRef, store, presentation, panelPositionManager, resizePane, writeAnnotation, scope }
}

describe('窄窗格里的批注卡片', () => {
  it('窗格放不下批注列时收成卡片；点有批注段落的图标打开这一段，再点一次关上', async () => {
    const { presentation, resizePane, writeAnnotation, scope, store } = setup()
    await writeAnnotation('root-1', '2.4 倍的口径是什么？')
    await resizePane(NARROW_PANE)
    expect(presentation.mode.value).toBe('popover')

    presentation.toggleBlock('root-1')
    expect(presentation.openBlockId.value).toBe('root-1')
    presentation.toggleBlock('root-1')
    expect(presentation.openBlockId.value).toBeNull()

    // 没有批注的段落不会打开空卡片
    presentation.revealBlock('root-2')
    expect(presentation.openBlockId.value).toBeNull()

    store.cleanup()
    scope.stop()
  })

  it('窗格放得下时保持原来的列，图标不弹卡片', async () => {
    const { presentation, resizePane, writeAnnotation, scope, store } = setup()
    await writeAnnotation('root-1', '保持原样')
    await resizePane(WIDE_PANE)
    expect(presentation.mode.value).toBe('column')
    expect(presentation.columnWidth.value).toBe(230)

    presentation.toggleBlock('root-1')
    expect(presentation.openBlockId.value).toBeNull()

    store.cleanup()
    scope.stop()
  })

  it('给没有批注的段落写批注：草稿就在卡片里写，确认后写回文档，卡片留着', async () => {
    const { editor, presentation, resizePane, store, panelPositionManager, scope } = setup()
    await resizePane(NARROW_PANE)

    const request = blockId => requestAnnotation({
      target: { blockId },
      settlePending: () => settlePendingAnnotations({ annotationStore: store, panelPositionManager }),
      createDraft: target => startCreatingAnnotation({ ...target, annotationStore: store, panelPositionManager }),
      revealBlock: presentation.revealBlock,
    })
    const draftId = await request('root-2')
    expect(draftId).toEqual(expect.any(String))
    expect(presentation.openBlockId.value).toBe('root-2')

    await confirmCreatingAnnotation({
      blockId: 'root-2',
      content: '北段积水要先排查',
      annotationStore: store,
      panelPositionManager,
    })
    await nextTick()
    expect(readAnnotationsFromDocument(editor.state.doc)).toEqual([
      expect.objectContaining({ blockId: 'root-2', content: '北段积水要先排查' }),
    ])
    expect(presentation.openBlockId.value).toBe('root-2')

    // 已有批注的段落可以再写；写到一半又去另一段写，前一条写了的字先存下来，空的草稿不留。
    const second = await request('root-2')
    store.getAnnotationById(second).content = '第二条写到一半'
    await request('root-1')
    expect(presentation.openBlockId.value).toBe('root-1')
    await request('root-2')
    expect(readAnnotationsFromDocument(editor.state.doc).map(({ blockId, content }) => [blockId, content]))
      .toEqual([['root-2', '北段积水要先排查'], ['root-2', '第二条写到一半']])
    expect(store.getAnnotationsByBlockId('root-1')).toHaveLength(0)
    expect(store.getAnnotationsByBlockId('root-2')).toHaveLength(3)
    expect(presentation.openBlockId.value).toBe('root-2')

    store.cleanup()
    scope.stop()
  })

  it('改到一半时窗格变宽又变窄：草稿一直在，回到卡片时直接打开那一段接着写', async () => {
    const { editor, presentation, resizePane, writeAnnotation, store, scope } = setup()
    const annotationId = await writeAnnotation('root-1', '原来的批注')
    await resizePane(NARROW_PANE)
    presentation.toggleBlock('root-1')

    startEditingAnnotation({ annotationId, annotationStore: store })
    store.updateAnnotation(annotationId, { draftContent: '改到一半' })

    await resizePane(WIDE_PANE)
    expect(presentation.mode.value).toBe('column')
    expect(presentation.openBlockId.value).toBeNull()
    expect(store.getAnnotationById(annotationId)).toMatchObject({ state: 'editing', draftContent: '改到一半' })

    await resizePane(NARROW_PANE)
    expect(presentation.mode.value).toBe('popover')
    expect(presentation.openBlockId.value).toBe('root-1')
    expect(store.getAnnotationById(annotationId)).toMatchObject({ state: 'editing', draftContent: '改到一半' })
    // 草稿只在界面状态里，没保存前文档仍是原文
    expect(readAnnotationsFromDocument(editor.state.doc)[0]).toMatchObject({ content: '原来的批注' })

    store.cleanup()
    scope.stop()
  })

  it('点到卡片外面按“离开”收尾正在写的内容；因窗格变化而收起时不收尾', async () => {
    const { presentation, resizePane, writeAnnotation, store, scope } = setup()
    await writeAnnotation('root-1', '一条')
    await resizePane(NARROW_PANE)
    const commit = vi.fn()
    presentation.bindPendingCommit(commit)

    presentation.toggleBlock('root-1')
    await resizePane(WIDE_PANE)
    expect(commit).not.toHaveBeenCalled()

    await resizePane(NARROW_PANE)
    presentation.toggleBlock('root-1')
    presentation.closePopover('outside')
    expect(commit).toHaveBeenCalledTimes(1)

    store.cleanup()
    scope.stop()
  })

  it('删掉这一段的最后一条批注，卡片自动关；换文档时卡片也关', async () => {
    const { editorRef, presentation, resizePane, writeAnnotation, store, panelPositionManager, scope } = setup()
    const first = await writeAnnotation('root-1', '第一条')
    await resizePane(NARROW_PANE)
    presentation.toggleBlock('root-1')

    await deleteAnnotation({ annotationId: first, blockId: 'root-1', annotationStore: store, panelPositionManager })
    await nextTick()
    expect(presentation.openBlockId.value).toBeNull()

    await writeAnnotation('root-2', '另一段')
    presentation.toggleBlock('root-2')
    expect(presentation.openBlockId.value).toBe('root-2')
    editorRef.value = createEditor()
    await nextTick()
    expect(presentation.openBlockId.value).toBeNull()

    store.cleanup()
    scope.stop()
  })
})

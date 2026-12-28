// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { recordRenderVirtualizationBlockHeight } from '../state/blockHeightCacheRegistry'
import { getRootBlockRuntimeRegistry } from '../runtime/RootBlockRuntimeRegistry'
import { SCROLL_SETTLE_CORRECTION_MS } from '../renderVirtualizationConstants'
import { resolveBlockChromeRenderPlans } from '../../../ui/blockChromeHost/functions/resolveBlockChromeRenderPlans'
import { resolveBlockChromeHostSurfaceTargets } from '../../../ui/blockChromeHost/functions/resolveBlockChromeHostSurfaceTargets'
import type { ActiveChromeBlock } from '../../../ui/blockChromeHost/definitions/activeChromeBlocks'
import { resolveEditorScrollRoot } from '../../../ui/runtime/resolveEditorScrollRoot'
import { createVirtualizationIntegrationHarness, type VirtualizationIntegrationHarness } from './virtualizationIntegrationHarness'

function createTargetReadyBlockIds(
  harness: VirtualizationIntegrationHarness,
  blockIds: readonly string[]
): ReadonlySet<string> {
  const registry = getRootBlockRuntimeRegistry(harness.editor)
  return new Set(blockIds.filter((blockId) => registry.getHydrated(blockId)?.getChromeAnchor()))
}

describe('RenderVirtualization integration harness', () => {
  let harness: VirtualizationIntegrationHarness | null = null

  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    harness?.cleanup()
    harness = null
    vi.useRealTimers()
  })

  it('方向键进入已装入的段落时不提前扩窗，结构编辑仍按实测高度换窗', () => {
    harness = createVirtualizationIntegrationHarness({ blockCount: 160, clientHeight: 1600 })
    harness.flushAllFrames()
    const initial = harness.engine.getSnapshot().hydratedBlockIds
    expect(initial).toContain('block-1')
    // 首屏短段实测后，下一次规划会装入更多正文。方向键的原生选区尚未同步给编辑器。
    const paragraph = document.createElement('div')
    vi.spyOn(paragraph, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 640, 36))
    for (const id of initial) recordRenderVirtualizationBlockHeight(id, paragraph, harness.editor)
    harness.editorRoot.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
    harness.flushAllFrames()
    expect(harness.engine.getSnapshot().hydratedBlockIds).toEqual(initial)

    harness.editorRoot.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    harness.flushAllFrames()
    expect(harness.engine.getSnapshot().hydratedBlockIds.length).toBeGreaterThan(initial.length)
  })

  it('connects engine hydrated window, runtime handles, and BlockChromeHost surface targets', () => {
    const currentHarness = createVirtualizationIntegrationHarness({
      blockCount: 40,
      maxWindowBlockCount: 6,
    })
    harness = currentHarness
    currentHarness.flushAllFrames()
    currentHarness.syncRuntimeHandlesFromPluginState()
    const hydratedBlockId = currentHarness.engine.getSnapshot().hydratedBlockIds[0]
    const offscreenBlockId = 'block-30'
    const activeBlocks: ActiveChromeBlock[] = [
      {
        blockId: hydratedBlockId,
        sources: ['focused', 'revision-toolbar', 'history-mode'],
      },
      {
        blockId: offscreenBlockId,
        sources: ['focused', 'revision-toolbar', 'history-mode'],
      },
    ]
    const renderPlans = resolveBlockChromeRenderPlans({
      activeBlocks,
      targetReadyBlockIds: createTargetReadyBlockIds(
        currentHarness,
        activeBlocks.map((block) => block.blockId)
      ),
    })

    const surfaceTargets = resolveBlockChromeHostSurfaceTargets({
      shouldRender: true,
      renderPlans,
      hydratedRevisionIndicatorBlockIds: [hydratedBlockId, offscreenBlockId],
      hydratedPinnedAnnotationHandleBlockIds: [],
      getRuntimeHandle: (blockId) => getRootBlockRuntimeRegistry(currentHarness.editor).getHydrated(blockId),
    })

    expect(renderPlans).toEqual([
      {
        blockId: hydratedBlockId,
        sources: ['focused', 'revision-toolbar', 'history-mode'],
        surfaces: ['left-handle', 'annotation-handle', 'revision-toolbar', 'history-panel'],
        targetReady: true,
      },
      {
        blockId: offscreenBlockId,
        sources: ['focused', 'revision-toolbar', 'history-mode'],
        surfaces: ['left-handle', 'annotation-handle', 'revision-toolbar', 'history-panel'],
        targetReady: false,
      },
    ])
    expect(surfaceTargets.map((target) => `${target.kind}:${target.blockId}`)).toEqual([
      `left-handle:${hydratedBlockId}`,
      `annotation-handle:${hydratedBlockId}`,
      `revision-indicator:${hydratedBlockId}`,
      `revision-toolbar:${hydratedBlockId}`,
      `history-panel:${hydratedBlockId}`,
    ])
  })

  it('resolves BlockChromeHost targets from the current editor owner when block ids overlap', () => {
    const first = createVirtualizationIntegrationHarness({
      blockCount: 20,
      blockIdPrefix: 'shared-block',
      maxWindowBlockCount: 4,
    })
    const second = createVirtualizationIntegrationHarness({
      blockCount: 20,
      blockIdPrefix: 'shared-block',
      maxWindowBlockCount: 4,
    })

    try {
      first.flushAllFrames()
      first.syncRuntimeHandlesFromPluginState()
      second.flushAllFrames()
      second.syncRuntimeHandlesFromPluginState()

      const blockId = second.engine.getSnapshot().hydratedBlockIds[0]
      const activeBlocks: ActiveChromeBlock[] = [{
        blockId,
        sources: ['focused', 'revision-toolbar', 'history-mode'],
      }]
      const renderPlans = resolveBlockChromeRenderPlans({
        activeBlocks,
        targetReadyBlockIds: createTargetReadyBlockIds(second, [blockId]),
      })
      const resolveSecondOwnerTargets = () => resolveBlockChromeHostSurfaceTargets({
        shouldRender: true,
        renderPlans,
        hydratedRevisionIndicatorBlockIds: [blockId],
        hydratedPinnedAnnotationHandleBlockIds: [],
        getRuntimeHandle: (targetBlockId) => getRootBlockRuntimeRegistry(second.editor).getHydrated(targetBlockId),
      })

      const targets = resolveSecondOwnerTargets()
      expect(targets).toHaveLength(5)
      targets.forEach((target) => {
        expect(second.editorRoot.contains(target.mountElement)).toBe(true)
        expect(first.editorRoot.contains(target.mountElement)).toBe(false)
      })

      first.cleanup()

      // 中文说明：Host target 是 action-time owner 查询，不能因为另一个 editor
      // cleanup 了同名 blockId 的 runtime handle，就把当前 editor 的 Teleport 目标清掉。
      const targetsAfterFirstCleanup = resolveSecondOwnerTargets()
      expect(targetsAfterFirstCleanup).toHaveLength(5)
      targetsAfterFirstCleanup.forEach((target) => {
        expect(second.editorRoot.contains(target.mountElement)).toBe(true)
      })
    } finally {
      first.cleanup()
      second.cleanup()
    }
  })

  it('停稳后再滚一屏，下一帧只切换窗口两端的块，停下后可见正文仍然完整', () => {
    const current = createVirtualizationIntegrationHarness({
      blockCount: 160,
      clientHeight: 840,
      maxWindowBlockCount: 48,
    })
    harness = current
    // 模拟一屏 14 段的正文。真实命中位置来自滚动容器，不依赖缓存估高。
    const blocks = Array.from({ length: 160 }, (_, index) => {
      const block = document.createElement('div')
      block.className = 'root-block-outer'
      block.dataset.id = `block-${index}`
      current.editorRoot.append(block)
      return block
    })
    const hitTest = (_x: number, y: number) => [blocks[Math.floor((current.scrollRoot.scrollTop + y) / 60)]]
    Object.defineProperty(document, 'elementsFromPoint', { configurable: true, value: hitTest })
    try {
      current.setScrollTop(60 * 60)
      const before = current.engine.refreshNow('scroll-correction').hydratedBlockIds
      for (const offset of [120, 360, 840]) {
        current.setScrollTop(60 * 60 + offset)
        current.scrollRoot.dispatchEvent(new Event('scroll'))
      }
      current.flushAllFrames()
      const moving = current.engine.getSnapshot()
      const after = moving.hydratedBlockIds
      expect(moving.reason).toBe('scroll')
      expect(moving.requestedHydrateBlockIds.length).toBeGreaterThan(0)
      expect(moving.requestedHydrateBlockIds).toEqual(after.filter(id => !before.includes(id)))
      expect(moving.requestedDehydrateBlockIds).toEqual(before.filter(id => !after.includes(id)))
      // 这一屏以及下一小步将露出的段落都要有正文，不能等停止纠偏才补。
      const visible = Array.from({ length: 14 }, (_, index) => `block-${74 + index}`)
      expect(after).toEqual(expect.arrayContaining(visible))
      expect(before).not.toContain('block-92')
      expect(current.getVirtualizationState().hydratedSet.has('block-92')).toBe(true)

      vi.advanceTimersByTime(SCROLL_SETTLE_CORRECTION_MS + 1)
      const settled = current.engine.getSnapshot()
      expect(settled.reason).toBe('scroll-correction')
      expect(settled.hydratedBlockIds).toEqual(expect.arrayContaining(visible))
    } finally {
      Reflect.deleteProperty(document, 'elementsFromPoint')
    }
  })

  it('按住滚动条连续拖动时保持窗口，停住不松手能读到目标段，松手再纠偏', () => {
    harness = createVirtualizationIntegrationHarness({
      blockCount: 120,
      maxWindowBlockCount: 8,
      clientHeight: 240,
      estimatedDocumentHeight: 14400,
    })
    harness.flushAllFrames()
    const initialSnapshot = harness.engine.getSnapshot()

    harness.scrollRoot.dispatchEvent(new MouseEvent('mousedown', {
      clientX: 790,
      clientY: 120,
    }))
    harness.setScrollTop(3600)
    harness.scrollRoot.dispatchEvent(new Event('scroll'))
    harness.flushAllFrames()
    expect(harness.engine.getSnapshot().hydratedBlockIds).toEqual(initialSnapshot.hydratedBlockIds)

    vi.advanceTimersByTime(SCROLL_SETTLE_CORRECTION_MS)
    harness.flushAllFrames()
    const preview = harness.engine.getSnapshot()
    expect(preview.reason).toBe('scroll')
    expect(preview.hydratedBlockIds).toContain('block-30')
    expect(preview.scrollTop).toBe(3600)

    window.dispatchEvent(new MouseEvent('mouseup'))
    vi.advanceTimersByTime(SCROLL_SETTLE_CORRECTION_MS + 1)

    const afterReleaseSnapshot = harness.engine.getSnapshot()
    expect(afterReleaseSnapshot.reason).toBe('scroll-correction')
    expect(afterReleaseSnapshot.hydratedBlockIds).not.toEqual(initialSnapshot.hydratedBlockIds)
    expect(afterReleaseSnapshot.scrollTop).toBe(3600)
  })

  it('工作台里打开大文档：引擎先于正文挂载建好，外层还有同名不滚动的 shell，滚动正文后视口照样补齐', () => {
    harness = createVirtualizationIntegrationHarness({
      blockCount: 120,
      maxWindowBlockCount: 8,
      clientHeight: 240,
      estimatedDocumentHeight: 14400,
      workspaceStageLayout: true,
      deferEditorMount: true,
      getScrollRoot: resolveEditorScrollRoot,
    })
    harness.flushAllFrames()

    // 编辑器组件挂载完成：正文进入文档，滚动容器就绪后同步一次（对应 syncScrollRootReady）
    harness.mountEditor()
    harness.engine.refreshNow({ type: 'scheduled', label: 'scroll-root-ready' })
    harness.flushAllFrames()
    const topWindow = harness.engine.getSnapshot().hydratedBlockIds
    expect(topWindow).toContain('block-0')

    // 用户滚到中间：引擎必须听到正文所在容器的滚动，把那一屏补上
    harness.setScrollTop(3600)
    harness.scrollRoot.dispatchEvent(new Event('scroll'))
    harness.flushAllFrames()
    vi.advanceTimersByTime(SCROLL_SETTLE_CORRECTION_MS + 1)
    harness.flushAllFrames()

    const afterScroll = harness.engine.getSnapshot()
    expect(afterScroll.scrollTop).toBe(3600)
    expect(afterScroll.hydratedBlockIds).toContain('block-30')
    expect(afterScroll.hydratedBlockIds).not.toContain('block-0')
  })

  it('cleanup cancels queued refreshes and clears runtime handles owned by the engine lifecycle', () => {
    harness = createVirtualizationIntegrationHarness({
      blockCount: 30,
      maxWindowBlockCount: 5,
    })
    harness.flushAllFrames()
    harness.syncRuntimeHandlesFromPluginState()
    expect(getRootBlockRuntimeRegistry(harness.editor).getDebugSnapshot().registeredCount).toBeGreaterThan(0)

    harness.engine.scheduleRefresh({ type: 'scheduled', label: 'after-cleanup' })
    expect(harness.pendingFrameCount()).toBe(1)

    harness.cleanup()
    harness.flushAllFrames()

    expect(getRootBlockRuntimeRegistry(harness.editor).getDebugSnapshot()).toEqual({
      registeredCount: 0,
      hydratedCount: 0,
      placeholderCount: 0,
      pendingHydratedWaiterCount: 0,
    })
    expect(harness.engine.getSnapshot().hydratedBlockIds).toEqual([])
  })
})

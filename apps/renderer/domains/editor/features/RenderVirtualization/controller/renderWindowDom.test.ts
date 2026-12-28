// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  getRenderVirtualizationBlockLayoutHeight,
  recordRenderVirtualizationBlockHeight,
  resetRenderVirtualizationBlockHeightCache,
} from '../state/blockHeightCacheRegistry'
import { initializePlaceholderHeight, readPlaceholderLayout, syncExistingPlaceholderHeights } from './renderWindowDom'
import { buildRootBlockMetrics, selectVisibleRenderWindow } from './renderWindowMath'

const owner = {}

function createMeasuredElement(height: number): HTMLElement {
  const element = document.createElement('div')
  vi.spyOn(element, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 100, height))
  return element
}

describe('syncExistingPlaceholderHeights', () => {
  afterEach(() => {
    resetRenderVirtualizationBlockHeightCache(owner)
    vi.restoreAllMocks()
  })

  it('输入锁让坐标采样落空时，仍按占位实际高度装入正在阅读的深处段落', () => {
    const editorRoot = document.createElement('div')
    const blockIds = Array.from({ length: 5001 }, (_, i) => String(i))
    initializePlaceholderHeight(owner, editorRoot, 72)
    const top = 4940 * Number.parseFloat(editorRoot.style.getPropertyValue('--editor-placeholder-height'))
    const { metrics } = buildRootBlockMetrics(blockIds, id => getRenderVirtualizationBlockLayoutHeight(id, owner))
    const window = selectVisibleRenderWindow({
      blockIds, metrics, viewportTop: top, viewportBottom: top + 720, overscanPx: 0,
      maxWindowBlockCount: 40, sampledBlockIds: [], preferDomSampling: false,
    })
    expect(window.blockIds).toContain('4940')

    // 窗口变窄，正文变高。首次测量必须能换掉上次的估值，不能当成本次的实测样本。
    for (const id of window.blockIds) {
      recordRenderVirtualizationBlockHeight(id, createMeasuredElement(96), owner)
    }
    syncExistingPlaceholderHeights({ editorRoot, owner })
    expect(editorRoot.style.getPropertyValue('--editor-placeholder-height')).toBe('96px')
    expect(getRenderVirtualizationBlockLayoutHeight('0', owner)).toBe(96)
  })

  it('同文中段复开时只复用未知块的高度，换宽度或字号后重估', () => {
    const root = document.createElement('div')
    document.body.append(root)
    try {
      let width = 640
      Object.defineProperty(root, 'clientWidth', { get: () => width })
      root.style.fontSize = '16px'
      initializePlaceholderHeight(owner, root)
      for (let i = 0; i < 12; i++) {
        recordRenderVirtualizationBlockHeight(String(i), createMeasuredElement(72), owner)
      }
      syncExistingPlaceholderHeights({ editorRoot: root, owner })
      const previous = readPlaceholderLayout(owner, root)
      if (!previous) throw new Error('没有记住长文的共享估高')

      const reopen = (position = previous, count = 12) => {
        initializePlaceholderHeight(owner, root, position.height, position.layout)
        for (let i = 0; i < count; i++) {
          recordRenderVirtualizationBlockHeight(String(i), createMeasuredElement(96), owner)
        }
        syncExistingPlaceholderHeights({ editorRoot: root, owner })
        expect(getRenderVirtualizationBlockLayoutHeight('1', owner)).toBe(96)
        expect(getRenderVirtualizationBlockLayoutHeight('unknown', owner))
          .toBe(Number.parseFloat(root.style.getPropertyValue('--editor-placeholder-height')))
        return root.style.getPropertyValue('--editor-placeholder-height')
      }

      expect(reopen()).toBe('72px')
      // 离开前已经改变排版，也不能把文首的旧估值归到新宽度。
      width = 400
      expect(readPlaceholderLayout(owner, root)).toEqual(previous)
      // 只有几个高块时样本不够，旧高度可以定位，但不能被记成新排版的可靠估值。
      expect(reopen(previous, 4)).toBe('72px')
      const partial = readPlaceholderLayout(owner, root)
      if (!partial) throw new Error('没有保留首屏定位高度')
      expect(reopen(partial)).toBe('96px')
      width = 640
      root.style.fontSize = '18px'
      expect(reopen()).toBe('96px')
    } finally {
      root.remove()
    }
  })

  it('syncs existing placeholder DOM to the adaptive cache height', () => {
    resetRenderVirtualizationBlockHeightCache(owner)
    for (let index = 0; index < 8; index += 1) {
      recordRenderVirtualizationBlockHeight(`measured-${index}`, createMeasuredElement(48), owner)
    }

    const editorRoot = document.createElement('div')
    const placeholder = document.createElement('div')
    placeholder.className = 'root-block-outer root-block-virtual-placeholder'
    placeholder.dataset.id = 'unknown-block'
    placeholder.style.minHeight = '120px'
    editorRoot.appendChild(placeholder)

    const known = placeholder.cloneNode()
    if (!(known instanceof HTMLElement)) throw new Error('缺少占位')
    known.dataset.id = 'tall-block'
    editorRoot.appendChild(known)
    recordRenderVirtualizationBlockHeight('tall-block', createMeasuredElement(144), owner)

    syncExistingPlaceholderHeights({ editorRoot, owner })
    expect(editorRoot.style.getPropertyValue('--editor-placeholder-height')).toBe('59px')
    expect(placeholder.style.minHeight).toBe('')
    expect(known.style.minHeight).toBe('144px')
    expect(syncExistingPlaceholderHeights({ editorRoot, owner }).updatedCount).toBe(0)
  })
})

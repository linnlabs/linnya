// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  getRenderVirtualizationBlockLayoutHeight,
  recordRenderVirtualizationBlockHeight,
  resetRenderVirtualizationBlockHeightCache,
} from '../state/blockHeightCacheRegistry'
import { initializePlaceholderHeight, syncExistingPlaceholderHeights } from './renderWindowDom'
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

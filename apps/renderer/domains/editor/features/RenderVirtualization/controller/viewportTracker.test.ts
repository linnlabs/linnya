// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SCROLL_SETTLE_CORRECTION_MS } from '../renderVirtualizationConstants'
import { createVirtualViewportTracker } from './viewportTracker'

function setElementMetric(
  el: HTMLElement,
  key: 'clientHeight' | 'scrollHeight',
  value: number
): void {
  Object.defineProperty(el, key, {
    configurable: true,
    value,
  })
}

function setElementRect(el: HTMLElement, rect: { left: number; right: number; top: number; bottom: number }): void {
  el.getBoundingClientRect = () => ({
    ...rect,
    width: rect.right - rect.left,
    height: rect.bottom - rect.top,
    x: rect.left,
    y: rect.top,
    toJSON: () => rect,
  } as DOMRect)
}

describe('createVirtualViewportTracker', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('滚动容器换了以后跟到新容器：旧容器的滚动不再触发刷新，新容器的滚动照常刷新', () => {
    const createScrollRoot = (): HTMLElement => {
      const element = document.createElement('div')
      setElementMetric(element, 'clientHeight', 800)
      setElementMetric(element, 'scrollHeight', 5000)
      setElementRect(element, { left: 0, right: 100, top: 0, bottom: 800 })
      return element
    }
    // 引擎在编辑器挂进文档之前就会装一次监听，那时拿到的可能不是正文真正所在的容器
    const staleRoot = createScrollRoot()
    const documentRoot = createScrollRoot()
    let currentRoot = staleRoot
    const scheduleRefresh = vi.fn()
    const tracker = createVirtualViewportTracker({
      getScrollRoot: () => currentRoot,
      nowMs: () => Date.now(),
      refreshNow: vi.fn(),
      scheduleRefresh,
    })
    tracker.install()

    currentRoot = documentRoot
    tracker.install()
    staleRoot.scrollTop = 600
    staleRoot.dispatchEvent(new Event('scroll'))
    expect(scheduleRefresh).not.toHaveBeenCalled()

    documentRoot.scrollTop = 600
    documentRoot.dispatchEvent(new Event('scroll'))
    expect(scheduleRefresh).toHaveBeenCalledWith({ type: 'scroll', source: 'native' })

    tracker.cleanup()
  })

  it('拖动停住时每个落点只预览一次，仍按住时不做测高纠偏', () => {
    const scrollRoot = document.createElement('div')
    setElementMetric(scrollRoot, 'clientHeight', 800)
    setElementMetric(scrollRoot, 'scrollHeight', 5000)
    setElementRect(scrollRoot, { left: 0, right: 100, top: 0, bottom: 800 })
    const refreshNow = vi.fn(() => {
      // 占位替换使浏览器自行调整了滚动位置，下一次原生 scroll 会回报这个值。
      scrollRoot.scrollTop += 20
    })
    const scheduleRefresh = vi.fn()
    const tracker = createVirtualViewportTracker({
      getScrollRoot: () => scrollRoot,
      nowMs: () => Date.now(),
      refreshNow,
      scheduleRefresh,
    })

    tracker.install()
    scrollRoot.dispatchEvent(new MouseEvent('mousedown', { clientX: 92, clientY: 200 }))
    scrollRoot.scrollTop = 1200
    scrollRoot.dispatchEvent(new Event('scroll'))

    expect(scheduleRefresh).not.toHaveBeenCalled()
    vi.advanceTimersByTime(SCROLL_SETTLE_CORRECTION_MS * 3)
    expect(refreshNow).toHaveBeenCalledTimes(1)
    expect(refreshNow).toHaveBeenCalledWith({ type: 'scroll', source: 'native' })
    scrollRoot.dispatchEvent(new Event('scroll'))
    vi.advanceTimersByTime(SCROLL_SETTLE_CORRECTION_MS)
    expect(refreshNow).toHaveBeenCalledTimes(1)

    scrollRoot.scrollTop = 2400
    scrollRoot.dispatchEvent(new Event('scroll'))
    vi.advanceTimersByTime(SCROLL_SETTLE_CORRECTION_MS * 3)
    expect(refreshNow).toHaveBeenCalledTimes(2)
    expect(refreshNow).toHaveBeenLastCalledWith({ type: 'scroll', source: 'native' })
    expect(scheduleRefresh).not.toHaveBeenCalled()

    window.dispatchEvent(new MouseEvent('mouseup'))
    vi.advanceTimersByTime(SCROLL_SETTLE_CORRECTION_MS + 1)

    expect(refreshNow).toHaveBeenLastCalledWith({ type: 'scroll', source: 'native', isCorrection: true })
    tracker.cleanup()
  })

  it('连续上下拖动后直接松手，只纠偏一次且不再预览旧落点', () => {
    const scrollRoot = document.createElement('div')
    setElementMetric(scrollRoot, 'clientHeight', 800)
    setElementMetric(scrollRoot, 'scrollHeight', 5000)
    setElementRect(scrollRoot, { left: 0, right: 100, top: 0, bottom: 800 })
    const refreshNow = vi.fn()
    const scheduleRefresh = vi.fn()
    const tracker = createVirtualViewportTracker({
      getScrollRoot: () => scrollRoot,
      nowMs: () => Date.now(),
      refreshNow,
      scheduleRefresh,
    })

    tracker.install()
    scrollRoot.dispatchEvent(new MouseEvent('mousedown', { clientX: 92, clientY: 200 }))

    for (const scrollTop of [1200, 2600, 900, 3200, 1400, 3600]) {
      scrollRoot.scrollTop = scrollTop
      scrollRoot.dispatchEvent(new Event('scroll'))
      vi.advanceTimersByTime(32)
    }

    expect(refreshNow).not.toHaveBeenCalled()
    expect(scheduleRefresh).not.toHaveBeenCalled()
    window.dispatchEvent(new MouseEvent('mouseup'))
    vi.advanceTimersByTime(SCROLL_SETTLE_CORRECTION_MS * 3)

    expect(scheduleRefresh).not.toHaveBeenCalled()
    expect(refreshNow).toHaveBeenCalledTimes(1)
    expect(refreshNow).toHaveBeenCalledWith({ type: 'scroll', source: 'native', isCorrection: true })
    tracker.cleanup()
  })

  it('keeps ordinary content-area scrolling on the normal scheduled refresh path', () => {
    const scrollRoot = document.createElement('div')
    setElementMetric(scrollRoot, 'clientHeight', 800)
    setElementMetric(scrollRoot, 'scrollHeight', 5000)
    setElementRect(scrollRoot, { left: 0, right: 100, top: 0, bottom: 800 })
    const scheduleRefresh = vi.fn()
    const tracker = createVirtualViewportTracker({
      getScrollRoot: () => scrollRoot,
      nowMs: () => Date.now(),
      refreshNow: vi.fn(),
      scheduleRefresh,
    })

    tracker.install()
    scrollRoot.dispatchEvent(new MouseEvent('mousedown', { clientX: 20, clientY: 200 }))
    scrollRoot.scrollTop = 300
    scrollRoot.dispatchEvent(new Event('scroll'))

    expect(scheduleRefresh).toHaveBeenCalledWith({ type: 'scroll', source: 'native' })
    tracker.cleanup()
  })

  it('does not enter scrollbar-drag mode when the pointer starts outside the scroll root vertical range', () => {
    const scrollRoot = document.createElement('div')
    setElementMetric(scrollRoot, 'clientHeight', 800)
    setElementMetric(scrollRoot, 'scrollHeight', 5000)
    setElementRect(scrollRoot, { left: 0, right: 100, top: 0, bottom: 800 })
    const refreshNow = vi.fn()
    const scheduleRefresh = vi.fn()
    const tracker = createVirtualViewportTracker({
      getScrollRoot: () => scrollRoot,
      nowMs: () => Date.now(),
      refreshNow,
      scheduleRefresh,
    })

    tracker.install()
    scrollRoot.dispatchEvent(new MouseEvent('mousedown', { clientX: 92, clientY: 900 }))
    scrollRoot.scrollTop = 1800
    scrollRoot.dispatchEvent(new Event('scroll'))

    expect(scheduleRefresh).toHaveBeenCalledWith({ type: 'scroll', source: 'native' })
    vi.advanceTimersByTime(SCROLL_SETTLE_CORRECTION_MS + 1)
    expect(refreshNow).toHaveBeenCalledWith({ type: 'scroll', source: 'native', isCorrection: true })
    tracker.cleanup()
  })

  it('does not enter scrollbar-drag mode when the scroll root has no overflow', () => {
    const scrollRoot = document.createElement('div')
    setElementMetric(scrollRoot, 'clientHeight', 800)
    setElementMetric(scrollRoot, 'scrollHeight', 800)
    setElementRect(scrollRoot, { left: 0, right: 100, top: 0, bottom: 800 })
    const scheduleRefresh = vi.fn()
    const tracker = createVirtualViewportTracker({
      getScrollRoot: () => scrollRoot,
      nowMs: () => Date.now(),
      refreshNow: vi.fn(),
      scheduleRefresh,
    })

    tracker.install()
    scrollRoot.dispatchEvent(new MouseEvent('mousedown', { clientX: 92, clientY: 200 }))
    scrollRoot.scrollTop = 160
    scrollRoot.dispatchEvent(new Event('scroll'))

    expect(scheduleRefresh).toHaveBeenCalledWith({ type: 'scroll', source: 'native' })
    tracker.cleanup()
  })

  it('keeps touchpad-like small scroll steps on the scheduled refresh path', () => {
    const scrollRoot = document.createElement('div')
    setElementMetric(scrollRoot, 'clientHeight', 800)
    setElementMetric(scrollRoot, 'scrollHeight', 5000)
    setElementRect(scrollRoot, { left: 0, right: 100, top: 0, bottom: 800 })
    const scheduleRefresh = vi.fn()
    const tracker = createVirtualViewportTracker({
      getScrollRoot: () => scrollRoot,
      nowMs: () => Date.now(),
      refreshNow: vi.fn(),
      scheduleRefresh,
    })

    tracker.install()
    for (const scrollTop of [24, 56, 104, 160]) {
      scrollRoot.scrollTop = scrollTop
      scrollRoot.dispatchEvent(new Event('scroll'))
    }

    expect(scheduleRefresh).toHaveBeenCalledTimes(4)
    for (const call of scheduleRefresh.mock.calls) {
      expect(call[0]).toEqual({ type: 'scroll', source: 'native' })
    }
    tracker.cleanup()
  })

  it('allows a large programmatic jump to preview and then settle-correct without a scrollbar pointer phase', () => {
    const scrollRoot = document.createElement('div')
    setElementMetric(scrollRoot, 'clientHeight', 800)
    setElementMetric(scrollRoot, 'scrollHeight', 5000)
    setElementRect(scrollRoot, { left: 0, right: 100, top: 0, bottom: 800 })
    const refreshNow = vi.fn()
    const scheduleRefresh = vi.fn()
    const tracker = createVirtualViewportTracker({
      getScrollRoot: () => scrollRoot,
      nowMs: () => Date.now(),
      refreshNow,
      scheduleRefresh,
    })

    tracker.install()
    scrollRoot.scrollTop = 1800
    scrollRoot.dispatchEvent(new Event('scroll'))

    // 中文说明：程序跳转 / editor-scroll 不应该被滚动条拖拽启发式吞掉。
    // 它需要先走 height-cache preview，让窗口尽快靠近目标，再由 settled correction 精确采样。
    expect(scheduleRefresh).toHaveBeenCalledWith({ type: 'scroll', source: 'native' })
    expect(refreshNow).not.toHaveBeenCalled()

    vi.advanceTimersByTime(SCROLL_SETTLE_CORRECTION_MS + 1)
    expect(refreshNow).toHaveBeenCalledWith({ type: 'scroll', source: 'native', isCorrection: true })
    tracker.cleanup()
  })

  it('cancels pending settled correction and pointer listeners on cleanup', () => {
    const scrollRoot = document.createElement('div')
    setElementMetric(scrollRoot, 'clientHeight', 800)
    setElementMetric(scrollRoot, 'scrollHeight', 5000)
    setElementRect(scrollRoot, { left: 0, right: 100, top: 0, bottom: 800 })
    const refreshNow = vi.fn()
    const scheduleRefresh = vi.fn()
    const tracker = createVirtualViewportTracker({
      getScrollRoot: () => scrollRoot,
      nowMs: () => Date.now(),
      refreshNow,
      scheduleRefresh,
    })

    tracker.install()
    scrollRoot.scrollTop = 300
    scrollRoot.dispatchEvent(new Event('scroll'))
    tracker.cleanup()

    vi.advanceTimersByTime(SCROLL_SETTLE_CORRECTION_MS + 1)
    window.dispatchEvent(new MouseEvent('mouseup'))
    scrollRoot.scrollTop = 1200
    scrollRoot.dispatchEvent(new Event('scroll'))

    expect(scheduleRefresh).toHaveBeenCalledTimes(1)
    expect(refreshNow).not.toHaveBeenCalled()
  })

  it('ends scrollbar drag on window blur and runs one settled correction afterward', () => {
    const scrollRoot = document.createElement('div')
    setElementMetric(scrollRoot, 'clientHeight', 800)
    setElementMetric(scrollRoot, 'scrollHeight', 5000)
    setElementRect(scrollRoot, { left: 0, right: 100, top: 0, bottom: 800 })
    const refreshNow = vi.fn()
    const tracker = createVirtualViewportTracker({
      getScrollRoot: () => scrollRoot,
      nowMs: () => Date.now(),
      refreshNow,
      scheduleRefresh: vi.fn(),
    })

    tracker.install()
    scrollRoot.dispatchEvent(new MouseEvent('mousedown', { clientX: 92, clientY: 200 }))
    scrollRoot.scrollTop = 1200
    scrollRoot.dispatchEvent(new Event('scroll'))
    window.dispatchEvent(new Event('blur'))
    vi.advanceTimersByTime(SCROLL_SETTLE_CORRECTION_MS + 1)

    expect(refreshNow).toHaveBeenCalledTimes(1)
    expect(refreshNow).toHaveBeenCalledWith({ type: 'scroll', source: 'native', isCorrection: true })
    tracker.cleanup()
  })

  it('suppresses small native scroll echoes after an authoritative correction', () => {
    const scrollRoot = document.createElement('div')
    setElementMetric(scrollRoot, 'clientHeight', 800)
    setElementMetric(scrollRoot, 'scrollHeight', 5000)
    setElementRect(scrollRoot, { left: 0, right: 100, top: 0, bottom: 800 })
    const refreshNow = vi.fn()
    const scheduleRefresh = vi.fn()
    const tracker = createVirtualViewportTracker({
      getScrollRoot: () => scrollRoot,
      nowMs: () => Date.now(),
      refreshNow,
      scheduleRefresh,
    })

    tracker.install()
    tracker.updateObservedScrollTop(2400)
    scrollRoot.scrollTop = 2440
    scrollRoot.dispatchEvent(new Event('scroll'))

    // 中文说明：DOM correction 后浏览器可能回放一小段 scroll echo。
    // 这类 echo 不能重新走 height-cache preview，否则会把刚纠偏好的窗口闪回粗估窗口。
    expect(scheduleRefresh).not.toHaveBeenCalled()
    expect(refreshNow).not.toHaveBeenCalled()

    vi.advanceTimersByTime(SCROLL_SETTLE_CORRECTION_MS + 1)
    expect(refreshNow).toHaveBeenCalledTimes(1)
    expect(refreshNow).toHaveBeenCalledWith({ type: 'scroll', source: 'native', isCorrection: true })
    tracker.cleanup()
  })

  it('ignores unchanged scroll events without rescheduling correction work', () => {
    const scrollRoot = document.createElement('div')
    setElementMetric(scrollRoot, 'clientHeight', 800)
    setElementMetric(scrollRoot, 'scrollHeight', 5000)
    setElementRect(scrollRoot, { left: 0, right: 100, top: 0, bottom: 800 })
    const refreshNow = vi.fn()
    const scheduleRefresh = vi.fn()
    const tracker = createVirtualViewportTracker({
      getScrollRoot: () => scrollRoot,
      nowMs: () => Date.now(),
      refreshNow,
      scheduleRefresh,
    })

    tracker.install()
    scrollRoot.scrollTop = 0
    scrollRoot.dispatchEvent(new Event('scroll'))

    expect(scheduleRefresh).not.toHaveBeenCalled()
    vi.advanceTimersByTime(SCROLL_SETTLE_CORRECTION_MS + 1)
    expect(refreshNow).not.toHaveBeenCalled()
    tracker.cleanup()
  })
})

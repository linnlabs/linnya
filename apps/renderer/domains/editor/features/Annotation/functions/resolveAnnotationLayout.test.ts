import { describe, expect, it } from 'vitest'
import {
  resolveAnnotationColumnWidth,
  resolveAnnotationHandleLabelKey,
  resolveAnnotationLayoutMode,
  summarizeAnnotationHandle,
} from './resolveAnnotationLayout'

// 正文右边界 600、列宽 250 时，列需要的窗格宽度：600 + 32 + 6 + 250 + 16 = 904。
const FITS_EXACTLY = 904

describe('批注摆法：按文档窗格能否放下整列决定', () => {
  it('窗格放得下整列时保持原来的列，差一像素就整列收成卡片', () => {
    const base = { contentRight: 600, columnWidth: 250, previousMode: 'column' as const }
    expect(resolveAnnotationLayoutMode({ ...base, paneWidth: FITS_EXACTLY })).toBe('column')
    expect(resolveAnnotationLayoutMode({ ...base, paneWidth: FITS_EXACTLY - 1 })).toBe('popover')
  })

  it('从卡片切回列要明显放得下，拖分隔线停在切换点附近时不来回跳', () => {
    const base = { contentRight: 600, columnWidth: 250, previousMode: 'popover' as const }
    expect(resolveAnnotationLayoutMode({ ...base, paneWidth: FITS_EXACTLY })).toBe('popover')
    expect(resolveAnnotationLayoutMode({ ...base, paneWidth: FITS_EXACTLY + 23 })).toBe('popover')
    expect(resolveAnnotationLayoutMode({ ...base, paneWidth: FITS_EXACTLY + 24 })).toBe('column')
  })

  it('列宽按窗格宽度分档，右栏打开把窗格挤窄时列也跟着变窄', () => {
    expect(resolveAnnotationColumnWidth(1400)).toBe(250)
    expect(resolveAnnotationColumnWidth(1100)).toBe(230)
    expect(resolveAnnotationColumnWidth(900)).toBe(210)
  })
})

describe('段落批注图标显示什么', () => {
  it('没有批注时是“添加批注”，新建中还没确认的草稿不算一条', () => {
    const summary = summarizeAnnotationHandle([{ state: 'creating' }])
    expect(summary).toEqual({ status: 'none', count: 0 })
    expect(resolveAnnotationHandleLabelKey(summary)).toBe('editor.annotation.handle.add')
  })

  it('只要还有一条没解决就按普通批注显示，两条以上报条数', () => {
    const summary = summarizeAnnotationHandle([{ state: 'resolved' }, { state: 'confirmed' }, { state: 'editing' }])
    expect(summary).toEqual({ status: 'active', count: 3 })
    expect(resolveAnnotationHandleLabelKey(summary)).toBe('editor.annotation.handle.many')
  })

  it('全部解决后显示为已解决', () => {
    const summary = summarizeAnnotationHandle([{ state: 'resolved' }])
    expect(summary).toEqual({ status: 'resolved', count: 1 })
    expect(resolveAnnotationHandleLabelKey(summary)).toBe('editor.annotation.handle.one')
  })
})

import { describe, expect, it } from 'vitest'
import { layoutCommentGroups } from './layoutCommentGroups'
import { doesCommentColumnFit, resolveCommentSurface } from './resolveCommentSurface'

const groups = [
  { blockId: 'a', top: 0, height: 60 },
  { blockId: 'b', top: 40, height: 60 },
  { blockId: 'c', top: 80, height: 60 },
  { blockId: 'd', top: 400, height: 60 },
]
const place = (held: string | null, boxes = groups) => Object.fromEntries(layoutCommentGroups(boxes, held, 8))

describe('正文旁几组评论的让位', () => {
  it('没有打开的，从上往下依次让开；放得下的与段落对齐', () => {
    expect(place(null)).toEqual({ a: 0, b: 68, c: 136, d: 400 })
  })

  it('打开中间一条：它对齐自己的段落，上面的往上让，下面的往下让；够不着的不动', () => {
    const opened = groups.map(group => ({ ...group, top: group.top + 100, height: group.blockId === 'c' ? 330 : 60 }))
    expect(place('c', opened)).toEqual({ a: 44, b: 112, c: 180, d: 518 })
    expect(place('d')).toEqual({ a: 0, b: 68, c: 136, d: 400 })
  })

  it('打开的靠近文档开头，上面几组让不出地方时整串往下移，不会跑到看不见的地方', () => {
    expect(place('c')).toEqual({ a: 0, b: 68, c: 136, d: 400 })
  })
})

describe('评论实际怎么摆', () => {
  it.each([
    ['放得下就排一列', { display: 'cards', listOpen: false, columnFits: true }, { column: true, icons: false, popover: false, marks: 'all' }],
    ['放不下自动改用图标', { display: 'cards', listOpen: false, columnFits: false }, { column: false, icons: true, popover: true, marks: 'all' }],
    ['一直只用图标', { display: 'icons', listOpen: false, columnFits: true }, { column: false, icons: true, popover: true, marks: 'all' }],
    ['列表打开时不排列也不弹卡片', { display: 'cards', listOpen: true, columnFits: true }, { column: false, icons: true, popover: false, marks: 'all' }],
    ['隐藏时只画正在看的标记，列表打开也一样', { display: 'hidden', listOpen: true, columnFits: true }, { column: false, icons: false, popover: false, marks: 'active' }],
  ] as const)('%s', (_name, input, surface) => {
    expect(resolveCommentSurface(input)).toEqual(surface)
  })

  it('宽度停在切换点附近时不来回切', () => {
    const measure = { contentRight: 700, columnWidth: 210 }
    expect(doesCommentColumnFit({ ...measure, paneWidth: 964, fitted: true })).toBe(true)
    expect(doesCommentColumnFit({ ...measure, paneWidth: 963, fitted: true })).toBe(false)
    expect(doesCommentColumnFit({ ...measure, paneWidth: 964, fitted: false })).toBe(false)
    expect(doesCommentColumnFit({ ...measure, paneWidth: 988, fitted: false })).toBe(true)
  })
})

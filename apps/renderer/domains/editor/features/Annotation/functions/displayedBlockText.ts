import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { readBlockText } from '@linnya/markdown-document-core/block-text'

/** 待审修订怎么显示这几个字：正文里本来就有、准备新增，或准备删除。 */
type DisplayedChange = 'plain' | 'insert' | 'delete'

interface DisplayedSegment {
  readonly text: string
  /** 相对根块起点的位置。 */
  readonly from: number
  readonly to: number
  readonly change: DisplayedChange
}

interface DisplayedLine {
  readonly from: number
  readonly segments: readonly DisplayedSegment[]
}

/**
 * 一个根块的文字，连同每个字在文档里的位置。位置都相对根块起点，同一个根块节点可以重复使用。
 *
 * 文字口径与 `readBlockText` 完全一致；多出来的只有“位置”和“待审修订算不算正文”。
 */
export interface DisplayedText {
  readonly text: string
  readonly lines: readonly DisplayedLine[]
}

function readChange(node: ProseMirrorNode): DisplayedChange {
  const change: unknown = node.marks.find(mark => mark.type.name === 'revisionMark')?.attrs.changeType
  return change === 'insert' || change === 'delete' ? change : 'plain'
}

/** 编辑器里正在显示的全部文字，新增和删除都在内；没有可选文字的块（代码、图片等）返回 null。 */
function readDisplayedLines(root: ProseMirrorNode): readonly DisplayedLine[] | null {
  const lines: DisplayedLine[] = []
  root.descendants((node, position) => {
    if (!node.isTextblock) return true
    // 哪些文字块能评论由共用口径决定（代码块不能），这里不另列名单。
    if (readBlockText(node) === null) return false
    const from = position + 2
    const segments: DisplayedSegment[] = []
    node.forEach((child, offset) => {
      segments.push({
        // 单看一个行内节点的文字时借用它所在的文字块取，占位规则仍只有一份。
        text: child.text ?? readBlockText(node.copy(node.content.cut(offset, offset + child.nodeSize))) ?? '',
        from: from + offset,
        to: from + offset + child.nodeSize,
        change: readChange(child),
      })
    })
    lines.push({ from, segments })
    return false
  })
  return lines.length === 0 ? null : lines
}

function toDisplayedText(lines: readonly DisplayedLine[]): DisplayedText {
  return { lines, text: lines.map(line => line.segments.map(segment => segment.text).join('')).join('\n') }
}

const baselineTexts = new WeakMap<ProseMirrorNode, DisplayedText | null>()

/** 这个根块现在的正文：待审的新增还不是正文，标为删除的字仍在正文里。 */
export function readBaselineText(root: ProseMirrorNode): DisplayedText | null {
  const cached = baselineTexts.get(root)
  if (cached !== undefined) return cached
  const lines = readDisplayedLines(root)
  const baseline = lines && toDisplayedText(lines.map(line => ({
    ...line, segments: line.segments.filter(segment => segment.change !== 'insert'),
  })))
  baselineTexts.set(root, baseline)
  return baseline
}

/**
 * 显示的文字与另一版正文（保存的基线、接受后、部分接受后）逐字对齐，返回留在那一版里的部分；对不上时返回 null。
 *
 * 那一版总是“每个新增、删除片段取或舍”的结果，所以不用知道用户按了接受还是拒绝，也不用分表格与普通段落：
 * 表格新增、删除的整行整列里，空单元格没有文字可挂标记，允许整格不要。
 */
export function alignDisplayedText(root: ProseMirrorNode, target: string): DisplayedText | null {
  const baseline = readBaselineText(root)
  if (baseline?.text === target) return baseline
  const lines = readDisplayedLines(root)
  if (!lines) return null
  // 同一个岔口走不通一次就不再走，片段很多时也只有“片段数 × 位置数”种情况。
  const deadEnds = new Set<string>()

  const visitLine = (lineIndex: number, offset: number, started: boolean): readonly DisplayedLine[] | null => {
    if (lineIndex === lines.length) return offset === target.length ? [] : null
    const line = lines[lineIndex]
    const separator = started ? 1 : 0
    if (!separator || target[offset] === '\n') {
      const kept = visitSegment(lineIndex, 0, offset + separator)
      if (kept) return kept
    }
    const removable = lines.length > 1 && line.segments.every(segment => segment.change !== 'plain')
    return removable ? visitLine(lineIndex + 1, offset, started) : null
  }

  const visitSegment = (lineIndex: number, segmentIndex: number, offset: number): readonly DisplayedLine[] | null => {
    const line = lines[lineIndex]
    if (segmentIndex === line.segments.length) {
      const rest = visitLine(lineIndex + 1, offset, true)
      return rest && [{ from: line.from, segments: [] }, ...rest]
    }
    const key = `${lineIndex}:${segmentIndex}:${offset}`
    if (deadEnds.has(key)) return null
    const segment = line.segments[segmentIndex]
    const keep = () => {
      if (!target.startsWith(segment.text, offset)) return null
      const rest = visitSegment(lineIndex, segmentIndex + 1, offset + segment.text.length)
      return rest && [{ from: line.from, segments: [segment, ...rest[0].segments] }, ...rest.slice(1)]
    }
    const drop = () => visitSegment(lineIndex, segmentIndex + 1, offset)
    const found = segment.change === 'plain' ? keep()
      : segment.change === 'delete' ? keep() ?? drop() : drop() ?? keep()
    if (!found) deadEnds.add(key)
    return found
  }

  const kept = visitLine(0, 0, false)
  return kept && toDisplayedText(kept)
}

/** 文档位置（相对根块）换成文字下标；落在没有留下的片段里时，收到它前面留下的最后一个字之后。 */
export function readTextOffset(displayed: DisplayedText, position: number): number {
  let offset = 0
  for (const [index, line] of displayed.lines.entries()) {
    if (line.from > position) break
    if (index > 0) offset += 1
    for (const segment of line.segments) {
      if (position <= segment.from) break
      offset += position >= segment.to ? segment.text.length : position - segment.from
    }
  }
  return offset
}

/** 文字下标换成文档位置（相对根块）。`edge` 说明这是选区的哪一头：两头都贴着字，不把夹在旁边的新增片段圈进来。 */
export function readTextPosition(displayed: DisplayedText, offset: number, edge: 'start' | 'end'): number | null {
  let passed = 0
  let position: number | null = null
  for (const [index, line] of displayed.lines.entries()) {
    if (index > 0) passed += 1
    if (passed > offset) break
    position = line.from
    for (const segment of line.segments) {
      const inside = offset - passed
      if (inside < 0) break
      if (inside < segment.text.length || (edge === 'end' && inside === segment.text.length)) {
        return inside === segment.text.length ? segment.to : segment.from + inside
      }
      passed += segment.text.length
      position = segment.to
    }
  }
  return position
}

/**
 * 整段被替换的原文，接受后应指到替换它的新文字：选中“50”，接受“50 → 60”以后，说的就是“60”。
 * 只盖住被删文字的一部分时不扩，无从知道新文字里哪几个字与它对应。
 */
export function includeReplacementText(root: ProseMirrorNode, from: number, to: number): { from: number; to: number } {
  const range = { from, to }
  for (const line of readDisplayedLines(root) ?? []) {
    const segments = line.segments
    segments.forEach((segment, index) => {
      if (segment.change !== 'delete' || segment.from < from || segment.to > to) return
      for (let next = index + 1; segments[next]?.change === 'insert' && segments[next].from === range.to; next += 1) {
        range.to = segments[next].to
      }
      for (let previous = index - 1; segments[previous]?.change === 'insert' && segments[previous].to === range.from; previous -= 1) {
        range.from = segments[previous].from
      }
    })
  }
  return range
}

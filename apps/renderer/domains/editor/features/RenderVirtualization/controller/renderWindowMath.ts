/**
 * renderWindowMath.ts
 *
 * RootBlock 虚拟化窗口的纯计算层。
 *
 * 中文说明：
 * - 本文件不读取 DOM、不派发 ProseMirror transaction；
 * - 输入是 block 顺序、视口范围、高度缓存和可选 DOM 采样得到的 blockId；
 * - 输出是这次应该 hydrated 的窗口，以及窗口选择来源。
 */

export interface RootBlockMetric {
  blockId: string
  top: number
  bottom: number
  height: number
}

export interface ViewportBounds {
  scrollTop: number
  viewportTop: number
  viewportBottom: number
}

export interface WindowSelectionResult {
  blockIds: string[]
  anchorBlockId: string | null
  source: 'height-cache' | 'dom-anchor' | 'dom-anchor-reuse' | 'dom-anchor-shift' | 'dom-sample'
}

export interface BuildRootBlockMetricsResult {
  metrics: RootBlockMetric[]
  totalEstimatedHeight: number
}

export function buildRootBlockMetrics(
  blockIds: readonly string[],
  getLayoutHeight: (blockId: string) => number
): BuildRootBlockMetricsResult {
  const metrics: RootBlockMetric[] = []
  let cursor = 0
  for (const blockId of blockIds) {
    const height = getLayoutHeight(blockId)
    metrics.push({
      blockId,
      top: cursor,
      bottom: cursor + height,
      height,
    })
    cursor += height
  }
  return {
    metrics,
    totalEstimatedHeight: cursor,
  }
}

export function selectWindowBlockIds(params: {
  metrics: readonly RootBlockMetric[]
  viewportTop: number
  viewportBottom: number
  overscanPx: number
  maxWindowBlockCount: number
}): string[] {
  const minTop = Math.max(0, params.viewportTop - params.overscanPx)
  const maxBottom = params.viewportBottom + params.overscanPx
  const result: string[] = []

  for (const metric of params.metrics) {
    if (metric.bottom <= minTop) continue
    if (metric.top >= maxBottom) {
      if (result.length > 0) break
      continue
    }
    result.push(metric.blockId)
    if (result.length >= params.maxWindowBlockCount) break
  }

  return result
}

export function selectWindowAroundAnchor(params: {
  blockIds: readonly string[]
  anchorBlockId: string
  maxWindowBlockCount: number
}): string[] {
  const anchorIndex = params.blockIds.indexOf(params.anchorBlockId)
  if (anchorIndex < 0) return []

  const safeWindowCount = Math.max(1, params.maxWindowBlockCount)
  const beforeCount = Math.floor((safeWindowCount - 1) / 2)
  const start = Math.max(0, anchorIndex - beforeCount)
  const end = Math.min(params.blockIds.length, start + safeWindowCount)
  return params.blockIds.slice(Math.max(0, end - safeWindowCount), end)
}

function areWindowsEqual(left: readonly string[], right: readonly string[]): boolean {
  if (left.length !== right.length) return false
  return left.every((blockId, index) => blockId === right[index])
}

function resolveWindowEdgeGuard(windowBlockCount: number): number {
  const safeWindowCount = Math.max(1, windowBlockCount)
  // 锚点在视口中间。混排文档一屏可见约 14 块，原先 16% 的余量刚够半屏，
  // 下一个滚轮事件送达时，视口下沿就已越过有正文的部分。
  const preferredGuard = Math.max(6, Math.floor(safeWindowCount / 3))
  const maxUsefulGuard = Math.max(1, Math.floor((safeWindowCount - 1) / 2))
  return Math.min(preferredGuard, maxUsefulGuard)
}

function currentWindowBounds(blockIds: readonly string[], current: readonly string[], anchorIndex: number) {
  // 锚点通常还在旧窗口内。必须逐个核对，窗口两端之间可能发生插入或重排。
  const offset = current.indexOf(blockIds[anchorIndex])
  const start = anchorIndex - offset
  if (offset >= 0 && current.every((id, index) => blockIds[start + index] === id)) {
    return { firstIndex: start, lastIndex: start + current.length - 1 }
  }

  // 旧窗口可能已被重排或删块。按新顺序取仍存在的首尾，避免每个 ID 都从文首找一次。
  const remaining = new Set(current)
  let firstIndex = -1
  let lastIndex = -1
  for (let index = 0; index < blockIds.length && remaining.size > 0; index += 1) {
    if (!remaining.delete(blockIds[index])) continue
    if (firstIndex < 0) firstIndex = index
    lastIndex = index
  }
  return { firstIndex, lastIndex }
}

export function selectStableWindowAroundAnchor(params: {
  blockIds: readonly string[]
  anchorBlockId: string
  currentWindowBlockIds: readonly string[]
  maxWindowBlockCount: number
}): WindowSelectionResult | null {
  const safeWindowCount = Math.max(1, params.maxWindowBlockCount)
  const anchorIndex = params.blockIds.indexOf(params.anchorBlockId)
  if (anchorIndex < 0) return null

  const { firstIndex, lastIndex } = currentWindowBounds(params.blockIds, params.currentWindowBlockIds, anchorIndex)
  if (firstIndex < 0 || lastIndex - firstIndex + 1 > safeWindowCount) return null

  // 中文说明：普通滚动不需要每次都把窗口围绕 anchor 重新居中。
  // 只要 anchor 还在当前 hydrated 窗口的安全区里，就复用旧窗口，避免 20+ 个块反复 hydrate/dehydrate。
  const edgeGuard = resolveWindowEdgeGuard(safeWindowCount)
  const hasEnoughHeadroomBefore = firstIndex === 0 || anchorIndex - firstIndex >= edgeGuard
  const hasEnoughHeadroomAfter =
    lastIndex === params.blockIds.length - 1 || lastIndex - anchorIndex >= edgeGuard
  if (hasEnoughHeadroomBefore && hasEnoughHeadroomAfter) {
    return {
      blockIds: params.blockIds.slice(firstIndex, lastIndex + 1),
      anchorBlockId: params.anchorBlockId,
      source: 'dom-anchor-reuse',
    }
  }

  // 每次只挪一块会让连续滚动的每一帧都重挂节点并重算相邻块样式。
  // 一次预取一小段，同时在另一端留下安全余量，避免下一帧反向换回。
  const minimumShift = Math.max(1, Math.min(16, safeWindowCount - 2 * edgeGuard))
  let shiftedFirstIndex = firstIndex
  if (!hasEnoughHeadroomAfter) {
    // 首屏估高修正后窗口可能变大，应先扩展尾部，避免直接跳过仍在视口里的块。
    shiftedFirstIndex = Math.max(lastIndex + minimumShift, anchorIndex + edgeGuard) - safeWindowCount + 1
  } else if (!hasEnoughHeadroomBefore) {
    const requiredBackwardShift = (firstIndex + edgeGuard) - anchorIndex
    shiftedFirstIndex = firstIndex - Math.max(minimumShift, requiredBackwardShift)
  }

  const maxStartIndex = Math.max(0, params.blockIds.length - safeWindowCount)
  const startIndex = Math.min(maxStartIndex, Math.max(0, shiftedFirstIndex))
  const endIndex = Math.min(params.blockIds.length, startIndex + safeWindowCount)
  const shiftedBlockIds = params.blockIds.slice(Math.max(0, endIndex - safeWindowCount), endIndex)
  if (shiftedBlockIds.length === 0) return null

  return {
    blockIds: shiftedBlockIds,
    anchorBlockId: params.anchorBlockId,
    source: areWindowsEqual(shiftedBlockIds, params.currentWindowBlockIds)
      ? 'dom-anchor-reuse'
      : 'dom-anchor-shift',
  }
}

export function selectWindowAroundSampledBlocks(params: {
  blockIds: readonly string[]
  sampledBlockIds: readonly string[]
  maxWindowBlockCount: number
}): WindowSelectionResult | null {
  const sampledIndices = params.sampledBlockIds
    .map((blockId) => params.blockIds.indexOf(blockId))
    .filter((index) => index >= 0)
    .sort((left, right) => left - right)

  if (sampledIndices.length === 0) return null

  const firstIndex = sampledIndices[0]
  const lastIndex = sampledIndices[sampledIndices.length - 1]
  const sampledSpan = lastIndex - firstIndex + 1
  const safeWindowCount = Math.max(1, params.maxWindowBlockCount)

  if (sampledSpan >= safeWindowCount) {
    const medianIndex = sampledIndices[Math.floor(sampledIndices.length / 2)]
    const beforeCount = Math.floor(safeWindowCount / 2)
    const start = Math.max(0, medianIndex - beforeCount)
    const end = Math.min(params.blockIds.length, start + safeWindowCount)
    return {
      blockIds: params.blockIds.slice(Math.max(0, end - safeWindowCount), end),
      anchorBlockId: params.blockIds[medianIndex] ?? null,
      source: 'dom-sample',
    }
  }

  const remaining = safeWindowCount - sampledSpan
  const beforeCount = Math.floor(remaining / 2)
  let start = Math.max(0, firstIndex - beforeCount)
  let end = Math.min(params.blockIds.length, start + safeWindowCount)
  start = Math.max(0, end - safeWindowCount)

  const medianIndex = sampledIndices[Math.floor(sampledIndices.length / 2)]
  return {
    blockIds: params.blockIds.slice(start, end),
    anchorBlockId: params.blockIds[medianIndex] ?? null,
    source: 'dom-sample',
  }
}

export function selectVisibleRenderWindow(params: {
  blockIds: readonly string[]
  metrics?: readonly RootBlockMetric[]
  getMetricsForHeightCache?: () => readonly RootBlockMetric[]
  viewportTop: number
  viewportBottom: number
  overscanPx: number
  maxWindowBlockCount: number
  sampledBlockIds?: readonly string[]
  anchorBlockId?: string | null
  currentWindowBlockIds?: readonly string[]
  allowStableWindowReuse?: boolean
  preferDomSampling: boolean
}): WindowSelectionResult {
  if (params.preferDomSampling) {
    const sampledWindow = selectWindowAroundSampledBlocks({
      blockIds: params.blockIds,
      sampledBlockIds: params.sampledBlockIds ?? [],
      maxWindowBlockCount: params.maxWindowBlockCount,
    })
    if (sampledWindow) return sampledWindow
  }

  if (params.anchorBlockId) {
    if (params.allowStableWindowReuse) {
      const stableWindow = selectStableWindowAroundAnchor({
        blockIds: params.blockIds,
        anchorBlockId: params.anchorBlockId,
        currentWindowBlockIds: params.currentWindowBlockIds ?? [],
        maxWindowBlockCount: params.maxWindowBlockCount,
      })
      if (stableWindow) return stableWindow
    }

    const anchoredBlockIds = selectWindowAroundAnchor({
      blockIds: params.blockIds,
      anchorBlockId: params.anchorBlockId,
      maxWindowBlockCount: params.maxWindowBlockCount,
    })
    if (anchoredBlockIds.length > 0) {
      return {
        blockIds: anchoredBlockIds,
        anchorBlockId: params.anchorBlockId,
        source: 'dom-anchor',
      }
    }
  }

  // 首开尚未命中 DOM 时，文首窗口的起点已经确定。直接用估高算出的窗口容量，
  // 避免扫描全文后又按像素截短，卸掉刚挂好的首批正文，第一屏滚动时再挂回来。
  if (params.viewportTop === 0) {
    return {
      blockIds: params.blockIds.slice(0, params.maxWindowBlockCount),
      anchorBlockId: null,
      source: 'height-cache',
    }
  }

  const metrics = params.metrics ?? params.getMetricsForHeightCache?.() ?? []
  return {
    blockIds: selectWindowBlockIds({
      metrics,
      viewportTop: params.viewportTop,
      viewportBottom: params.viewportBottom,
      overscanPx: params.overscanPx,
      maxWindowBlockCount: params.maxWindowBlockCount,
    }),
    anchorBlockId: null,
    source: 'height-cache',
  }
}

export function shouldPreferDomSampling(params: {
  reasonPrefersDomSampling: boolean
}): boolean {
  // 中文说明：这里控制的是多点 DOM sample，不是单点 anchor。
  // 单点 anchor 是普通滚动的事实来源，用来避免超长文档里 height-cache 累计误差选错窗口；
  // 多点 sample 只给跳转 / 纠偏等需要更强覆盖的路径使用。
  return params.reasonPrefersDomSampling
}

export function difference(left: ReadonlySet<string>, right: ReadonlySet<string>): string[] {
  const result: string[] = []
  left.forEach((value) => {
    if (!right.has(value)) result.push(value)
  })
  return result
}

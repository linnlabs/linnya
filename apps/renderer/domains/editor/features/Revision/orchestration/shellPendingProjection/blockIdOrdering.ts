export const PERF_BLOCK_ID_SAMPLE_LIMIT = 12

export function makeBlockIdsKey(blockIds: readonly string[]): string {
  return blockIds.join('\u0001')
}

export function uniqueBlockIds(blockIds: readonly string[]): string[] {
  const seen = new Set<string>()
  const result: string[] = []

  for (const blockId of blockIds) {
    if (typeof blockId !== 'string' || blockId.length === 0 || seen.has(blockId)) continue
    seen.add(blockId)
    result.push(blockId)
  }

  return result
}

export function sampleBlockIds(blockIds: readonly string[]): string[] {
  return blockIds.slice(0, PERF_BLOCK_ID_SAMPLE_LIMIT)
}

export function orderHydratedBlockIdsByVisiblePriority(params: {
  visibleBlockIds: readonly string[]
  hydratedBlockIds: readonly string[]
}): string[] {
  const hydratedSet = new Set(params.hydratedBlockIds)
  const ordered: string[] = []
  const added = new Set<string>()

  for (const blockId of params.visibleBlockIds) {
    if (!hydratedSet.has(blockId) || added.has(blockId)) continue
    ordered.push(blockId)
    added.add(blockId)
  }

  for (const blockId of params.hydratedBlockIds) {
    if (added.has(blockId)) continue
    ordered.push(blockId)
    added.add(blockId)
  }

  return ordered
}

/** 预装区往往比一屏大好几倍。按实际锚点与段落之间的距离选批，执行仍按文档顺序。 */
export function selectProjectionBatchBlockIds(
  candidates: readonly string[],
  visible: readonly string[],
  anchor: string | null,
  limit: number
): string[] {
  const center = anchor === null ? -1 : visible.indexOf(anchor)
  if (center < 0) return candidates.slice(0, limit)

  const distance = new Map(visible.map((id, index) => [id, Math.abs(index - center)]))
  // 排在预装区以外的固定块仍按原顺序补齐本批；已展开的中心段仍用于定位下一批。
  const nearest = [...candidates].sort((a, b) =>
    (distance.get(a) ?? visible.length) - (distance.get(b) ?? visible.length))
  const selected = new Set(nearest.slice(0, limit))
  return candidates.filter(id => selected.has(id))
}

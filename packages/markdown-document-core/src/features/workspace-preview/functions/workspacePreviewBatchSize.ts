/** 分批续排时第一批排几个根块：够排出开头几行，又不会在一篇全是大表格的文档上卡住一帧。 */
export const WORKSPACE_PREVIEW_FIRST_BATCH_BLOCKS = 8;
/** 一批（生成节点、排版、表格定级）的目标耗时：16.7ms 的一帧里留一半给浏览器出帧。 */
const BATCH_TARGET_MS = 8;
/** 上限按 5000 块长文实测取：256 块一批约 7ms，再大就要超过目标。 */
const BATCH_MAX_BLOCKS = 256;

/**
 * 按上一批的实际耗时决定下一批排几个根块，使每批接近目标耗时。
 * 增长每次最多翻倍：上一批碰巧全是短段落时，下一批不会一下放大到撞上一串大表格。
 */
export function nextWorkspacePreviewBatchSize(blocks: number, elapsedMs: number): number {
  const fitted = Math.round((blocks * BATCH_TARGET_MS) / Math.max(elapsedMs, 0.5));
  return Math.max(1, Math.min(BATCH_MAX_BLOCKS, blocks * 2, fitted));
}

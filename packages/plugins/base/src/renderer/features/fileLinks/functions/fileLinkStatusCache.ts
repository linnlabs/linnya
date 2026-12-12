import type { LocalFileStatus } from '@app/schemas';

/**
 * 什么时候再问 Host 一次。格子每次渲染都会读状态，规则只决定“这次读要不要排进查询”：
 * - 查过的结果短时间内直接用，滚动来回不重复查同一个路径；
 * - “暂时”类状态（连不上、读不到、磁盘没接）过一会儿自动再查，文案里写了“稍后会自动再查”；
 * - 切回应用时整体换一代，正在显示的格子按 refresh 绕过 Host 的缓存重查。
 */
export const FILE_LINK_STATUS_TTL_MS = 60_000;
export const FILE_LINK_TRANSIENT_TTL_MS = 10_000;

export interface FileLinkStatusEntry {
  readonly status: LocalFileStatus;
  readonly checkedAt: number;
  /** 查询时的代数；切回应用会让代数加一。 */
  readonly epoch: number;
}

export function isTransientStatus(status: LocalFileStatus): boolean {
  if (status.state === 'volume_disconnected') return true;
  return (
    status.state === 'unreachable' &&
    (status.reason === 'timeout' || status.reason === 'io_error' || status.reason === 'volume_unknown')
  );
}

export function statusTtl(status: LocalFileStatus): number {
  return isTransientStatus(status) ? FILE_LINK_TRANSIENT_TTL_MS : FILE_LINK_STATUS_TTL_MS;
}

/** 返回这次读要不要查、按哪种新鲜度查；null 表示用缓存。 */
export function queryFreshness(
  entry: FileLinkStatusEntry | undefined,
  now: number,
  epoch: number
): 'cached' | 'refresh' | null {
  if (!entry) return 'cached';
  if (entry.epoch < epoch) return 'refresh';
  return now - entry.checkedAt >= statusTtl(entry.status) ? 'refresh' : null;
}

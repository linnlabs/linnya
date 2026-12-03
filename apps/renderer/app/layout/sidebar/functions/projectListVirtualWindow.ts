export const VIRTUAL_PROJECT_LIST_THRESHOLD = 60;
export const COLLAPSED_PROJECT_ROW_HEIGHT = 34;
export const EXPANDED_PROJECT_FALLBACK_HEIGHT = 194;
export const PROJECT_LIST_OVERSCAN_ROWS = 16;
export const DEFAULT_SIDEBAR_VIEWPORT_HEIGHT = 720;

export interface VirtualProjectWindowInput<T extends { readonly id: string }> {
  readonly projects: readonly T[];
  readonly scrollTop: number;
  readonly viewportHeight: number;
  readonly isProjectExpanded: (projectId: string) => boolean;
  readonly measuredHeights?: ReadonlyMap<string, number>;
  readonly threshold?: number;
  readonly overscanRows?: number;
}

export interface VirtualProjectWindow<T> {
  readonly enabled: boolean;
  readonly items: readonly T[];
  readonly startIndex: number;
  readonly endIndex: number;
  readonly beforeHeight: number;
  readonly afterHeight: number;
}

function estimateProjectGroupHeight(
  projectId: string,
  isExpanded: boolean,
  measuredHeights?: ReadonlyMap<string, number>,
): number {
  if (!isExpanded) return COLLAPSED_PROJECT_ROW_HEIGHT;
  const measured = measuredHeights?.get(projectId);
  return measured !== undefined && measured > COLLAPSED_PROJECT_ROW_HEIGHT
    ? measured
    : EXPANDED_PROJECT_FALLBACK_HEIGHT;
}

/**
 * 项目数量超过阈值时只挂载可视区附近的切片，避免数百个项目组常驻 DOM 拖慢侧栏显隐与返回切换。
 */
export function computeVirtualProjectWindow<T extends { readonly id: string }>(
  input: VirtualProjectWindowInput<T>,
): VirtualProjectWindow<T> {
  const { projects, isProjectExpanded, measuredHeights } = input;
  const threshold = input.threshold ?? VIRTUAL_PROJECT_LIST_THRESHOLD;
  if (projects.length <= threshold) {
    return {
      enabled: false,
      items: projects,
      startIndex: 0,
      endIndex: projects.length,
      beforeHeight: 0,
      afterHeight: 0,
    };
  }

  const overscanRows = input.overscanRows ?? PROJECT_LIST_OVERSCAN_ROWS;
  const scrollTop = Math.max(0, Number.isFinite(input.scrollTop) ? input.scrollTop : 0);
  const viewportHeight = Math.max(
    COLLAPSED_PROJECT_ROW_HEIGHT,
    Number.isFinite(input.viewportHeight) && input.viewportHeight > 0
      ? input.viewportHeight
      : DEFAULT_SIDEBAR_VIEWPORT_HEIGHT,
  );

  const heights = new Array<number>(projects.length);
  const offsets = new Array<number>(projects.length + 1);
  offsets[0] = 0;
  for (let index = 0; index < projects.length; index += 1) {
    const project = projects[index]!;
    const height = estimateProjectGroupHeight(project.id, isProjectExpanded(project.id), measuredHeights);
    heights[index] = height;
    offsets[index + 1] = offsets[index]! + height;
  }

  const totalHeight = offsets[projects.length]!;
  const clampedTop = Math.min(scrollTop, Math.max(0, totalHeight - viewportHeight));
  const targetBottom = clampedTop + viewportHeight;

  let rawStart = 0;
  while (rawStart < projects.length - 1 && offsets[rawStart + 1]! <= clampedTop) {
    rawStart += 1;
  }

  let rawEnd = rawStart + 1;
  while (rawEnd < projects.length && offsets[rawEnd]! < targetBottom) {
    rawEnd += 1;
  }

  const startIndex = Math.max(0, rawStart - overscanRows);
  const endIndex = Math.min(projects.length, rawEnd + overscanRows);

  return {
    enabled: true,
    items: projects.slice(startIndex, endIndex),
    startIndex,
    endIndex,
    beforeHeight: offsets[startIndex]!,
    afterHeight: Math.max(0, totalHeight - offsets[endIndex]!),
  };
}

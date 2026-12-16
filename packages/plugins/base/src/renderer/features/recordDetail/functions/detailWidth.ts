import { clamp } from '@linnya/foundation';

/**
 * 详情栏宽度规则。宽度是每位查看者自己的阅读偏好（同一台机器上所有表共用一个值），
 * 不进表格布局、不随文档同步：换宽度不该让协作者的界面跟着变。
 */
export const RECORD_DETAIL_WIDTH = { min: 320, initial: 380, max: 720 } as const;

/** 键盘调宽每次的步长，与宿主分栏把手一致。 */
export const RECORD_DETAIL_WIDTH_STEP = 16;

/**
 * 网格最窄可用宽：行号列 52 + 标题列与两列各按文字列默认宽 140 = 420 + 尾部新建列 44 + 20 竖滚动条与余量。
 * 其他类型的默认宽随格式在 90–220 之间（见 defaultColumnWidth），这里只估“看得到标题和两列”的下限，不跟着变。
 * 详情所在的横向区放不下“它 + 详情栏宽”时详情浮在网格上方，网格保持原宽不被挤窄（依据见 README 不变量 8）。
 */
export const GRID_MIN_USABLE_WIDTH = 536;

export function clampDetailWidth(width: number): number {
  return Math.round(clamp(width, RECORD_DETAIL_WIDTH.min, RECORD_DETAIL_WIDTH.max));
}

/** 本机存的是上次拖到的宽度；没有或不是数字时用初始宽，超出范围的旧值收回范围内。 */
export function parseStoredDetailWidth(raw: string | null): number {
  const width = raw === null ? Number.NaN : Number(raw);
  return Number.isFinite(width) ? clampDetailWidth(width) : RECORD_DETAIL_WIDTH.initial;
}

export function shouldDetailFloat(areaWidth: number, detailWidth: number): boolean {
  return areaWidth < GRID_MIN_USABLE_WIDTH + detailWidth;
}

/**
 * 把手在详情栏左缘：往左拖变宽。按下时的宽度加上指针向左移动的距离，再收进范围。
 */
export function widthAfterDrag(startWidth: number, startX: number, currentX: number): number {
  return clampDetailWidth(startWidth + (startX - currentX));
}

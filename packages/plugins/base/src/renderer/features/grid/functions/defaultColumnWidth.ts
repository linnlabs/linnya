import type { BaseColumnFormat, BaseColumnTypeId } from '@plugin/base/shared';
import { ratingMaxOf } from '../../../../shared/features/displayColumns/displayValues';

/**
 * 没有手动调过宽度的列，宽度由“类型 + 当前显示格式 + 列名”推导；不存进视图，换格式或改名后跟着变。
 * 用户拖过、双击自适应过的列以视图里存的宽度为准（见 `BaseGridColumn.storedWidth`），这里不参与。
 *
 * 各档数值来自 2026-12 在 Desktop 里按格子真实字体（13px 系统字体）量的最长常见值，中英两种界面取较宽者：
 * - 日期各写法最长 122（中文长格式），日期时间 24 小时标准写法 135；长格式或 12 小时各多约 30。
 * - 带前后缀的数字是“12,345,678.00”（108，含内边距）再加前后缀；货币最长 130（SGD、CHF）。
 * - 周期规则“每周一、三、五 09:00”连图标 173，下次时间“12月18日 周五 09:00”连图标 166；
 *   英文多天的每周规则（约 220）仍会截断，那是少数写法。
 * - 网址取常见文档链接；邮箱取“名.姓@公司域名”、电话取带国家码的写法，两者都另有复制图标（16）；
 *   文件取“2026年度报价单.pdf”连文件图标和标签内边距。
 * 目标是常见值不截断，不是任何值都不截断；更长的内容由用户拖宽或双击列边自适应。
 */
export const BASE_GRID_DEFAULT_COLUMN_WIDTH = 140;

/** 格子左右内边距各 10、1 像素分隔线，再留 4 像素给字宽估算的误差（大写字母和数字比估值略宽）。 */
const CELL_HORIZONTAL_CHROME = 25;
/** 列头除列名外的固定部分：左右内边距各 10、类型图标 14、两处间距各 4、菜单按钮 20，再留 4 像素余量。 */
const HEADER_CHROME = 66;
/** 评分每个图标 16 加间距 2。 */
const RATING_ICON_SLOT = 18;
/** “12,345,678.00”连格子内边距的宽度，带前后缀的数字在它之上加前后缀。 */
const NUMBER_CORE_WIDTH = 108;
/** 长日期写法（2026年12月28日）或 12 小时钟点（下午 12:30）各比标准写法多出的宽度。 */
const DATETIME_LONG_PART_EXTRA = 30;

type WidthColumn = {
  readonly type: BaseColumnTypeId;
  readonly label: string;
  readonly settings?: BaseColumnFormat;
};

/** 13px 格子文字的估宽：中日韩等全角字约 13，其余约 7.5。只用于推导默认宽和自适应，不追求逐像素。 */
export function estimateCellTextWidth(text: string): number {
  let width = 0;
  for (const ch of text) width += ch.charCodeAt(0) > 0x7f ? 13 : 7.5;
  return width;
}

/** 12px 中粗列名的估宽：全角字约 12，其余约 7（实测 “Auto number” 75、“自动编号” 48）。 */
function estimateHeaderLabelWidth(text: string): number {
  let width = 0;
  for (const ch of text) width += ch.charCodeAt(0) > 0x7f ? 12 : 7;
  return width;
}

/** 列头放下图标、整个列名和菜单按钮所需的宽度。 */
export function headerFitWidth(label: string): number {
  return Math.ceil(HEADER_CHROME + estimateHeaderLabelWidth(label));
}

/**
 * 只按内容推导的宽度。返回值比默认宽窄的类型（勾选、评分、自动编号、百分比数字、只显示色块），
 * 最终宽度还要放得下列头，见 `defaultColumnWidth`。
 */
function contentWidth(type: BaseColumnTypeId, settings: BaseColumnFormat | undefined): number {
  switch (type) {
    case 'number': {
      const affix = `${settings?.prefix ?? ''}${settings?.suffix ?? ''}`;
      return affix
        ? Math.max(BASE_GRID_DEFAULT_COLUMN_WIDTH, NUMBER_CORE_WIDTH + estimateCellTextWidth(affix))
        : BASE_GRID_DEFAULT_COLUMN_WIDTH;
    }
    case 'datetime':
    case 'created_time':
    case 'modified_time': {
      const longDate = settings?.dateFormat === 'long' || settings?.dateFormat === 'relative';
      const twelveHour = settings?.timeFormat === '12h';
      return (
        BASE_GRID_DEFAULT_COLUMN_WIDTH +
        (longDate ? DATETIME_LONG_PART_EXTRA : 0) +
        (twelveHour ? DATETIME_LONG_PART_EXTRA : 0)
      );
    }
    case 'recurrence':
      return settings?.recurrenceDisplay === 'next' ? 170 : 180;
    case 'url':
      return settings?.urlDisplay === 'domain' ? BASE_GRID_DEFAULT_COLUMN_WIDTH : 220;
    case 'email':
      return 200;
    case 'file':
      // 文件名放在带图标的标签里；确认过的“2026年度报价单.pdf”放得下，没确认过的另带“等你确认”时文件名从中间省略。
      return 200;
    case 'phone':
      return 160;
    case 'color':
      return settings?.colorDisplay === 'swatch' ? 0 : BASE_GRID_DEFAULT_COLUMN_WIDTH;
    case 'checkbox':
      return 0;
    case 'rating':
      return RATING_ICON_SLOT * ratingMaxOf(settings) + RATING_ICON_SLOT;
    case 'percent': {
      if (settings?.percentDisplay === 'bar') return BASE_GRID_DEFAULT_COLUMN_WIDTH;
      // 没设小数位时最多写两位（见 formatPercent）；常见到三位整数（125%），带负号的少见不计。
      const decimals = settings?.decimalPlaces ?? 2;
      return Math.ceil(
        CELL_HORIZONTAL_CHROME +
          estimateCellTextWidth(`100${decimals > 0 ? `.${'0'.repeat(decimals)}` : ''}%`)
      );
    }
    case 'autonumber': {
      // 不补零的列号码会长到四五位，按四位估；补零的按设定位数。
      const digits = Math.max(settings?.digits ?? 0, 4);
      return Math.ceil(
        CELL_HORIZONTAL_CHROME +
          estimateCellTextWidth(`${settings?.prefix ?? ''}${'0'.repeat(digits)}`)
      );
    }
    case 'text':
    case 'date':
    case 'select':
    case 'multi_select':
    case 'status':
    case 'relation':
    case 'image':
    case 'assignee':
    case 'modified_by':
    case 'currency':
      return BASE_GRID_DEFAULT_COLUMN_WIDTH;
  }
}

/**
 * 没有存宽度时这一列显示多宽。内容短的类型可以比默认窄，但列头至少放得下图标、列名和菜单按钮；
 * 列名再长也只撑到默认宽，免得一个长名字把短列撑得很宽（列名放不下时照常省略）。
 */
export function defaultColumnWidth(column: WidthColumn): number {
  const headerFloor = Math.min(BASE_GRID_DEFAULT_COLUMN_WIDTH, headerFitWidth(column.label));
  return Math.max(contentWidth(column.type, column.settings), headerFloor);
}

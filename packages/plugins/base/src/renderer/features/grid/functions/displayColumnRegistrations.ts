import type { JsonValue } from '@app/schemas';
import type {
  GridCellDisplayContext,
  GridCellEditorRegistration,
  GridCellParseResult,
} from '../definitions/cellEditorRegistry';
import {
  formatAutonumber,
  formatCurrency,
  formatPercent,
  isEmailText,
  isRatingValue,
  joinColors,
  normalizePhone,
  parseColorList,
  parseCurrencyText,
  parsePercentText,
  parseRatingText,
  percentFromFraction,
  ratingAgentText,
} from '../../../../shared/features/displayColumns/displayValues';
import type { BaseGridColumn } from '../definitions/gridTypes';

/**
 * 货币、百分比、电话、邮箱、评分、自动编号、颜色七种列的格子登记项。
 * 取值规则与后端共用 shared/features/displayColumns，这里只决定格子怎么显示、草稿怎么写。
 */

function textOf(value: JsonValue | undefined): string {
  return typeof value === 'string' ? value : '';
}

/** 宿主给了显示文字就用宿主的；数字按本列设置格式化，非数字的旧值原样显示。 */
function numberDisplay(format: (value: number, column?: BaseGridColumn) => string) {
  return (value: JsonValue | undefined, context?: GridCellDisplayContext): string => {
    if (context?.presentationText !== undefined) return context.presentationText;
    if (typeof value === 'number') return format(value, context?.column);
    return value === undefined || value === null ? '' : String(value);
  };
}

function parsedNumber(value: number | undefined, message: string): GridCellParseResult {
  return value === undefined ? { ok: false, message } : { ok: true, value };
}

export const currencyCellEditorRegistration: GridCellEditorRegistration = {
  typeId: 'currency',
  align: 'right',
  numeric: true,
  inputMode: 'decimal',
  editable: true,
  supportsMultiline: false,
  interactionMode: 'inline-text',
  displayKind: 'number',
  allowDirectType: true,
  formatDisplay: numberDisplay((value, column) => formatCurrency(value, column?.settings)),
  toDraft: value => (typeof value === 'number' ? String(value) : ''),
  parseDraft(draft) {
    if (draft.trim() === '') return { ok: true, value: null };
    return parsedNumber(parseCurrencyText(draft), 'base.grid.validation.invalidCurrency');
  },
};

export const percentCellEditorRegistration: GridCellEditorRegistration = {
  typeId: 'percent',
  align: 'right',
  numeric: true,
  inputMode: 'decimal',
  editable: true,
  supportsMultiline: false,
  interactionMode: 'inline-text',
  displayKind: 'number',
  allowDirectType: true,
  formatDisplay: numberDisplay((value, column) => formatPercent(value, column?.settings)),
  // 草稿写百分数（0.25 显示成 25），在格子里输入 25 就是 25%。
  toDraft: value => (typeof value === 'number' ? String(percentFromFraction(value)) : ''),
  parseDraft(draft) {
    if (draft.trim() === '') return { ok: true, value: null };
    return parsedNumber(parsePercentText(draft, 'percent'), 'base.grid.validation.invalidPercent');
  },
  /**
   * 粘贴的文字带 % 的按百分数；不带的按存储的小数（0.25 即 25%），与命令写入一致。
   * 填充柄从数字、货币列拖到百分比列也走这里，按小数读才能保持原值不变。
   * 粘贴没有像 CSV 导入那样逐列提问的位置；网格里复制出去的百分比带 %，复制回来不受影响。
   */
  parsePaste(text) {
    if (text.trim() === '') return { ok: true, value: null };
    return parsedNumber(parsePercentText(text, 'fraction'), 'base.grid.validation.invalidPercent');
  },
};

export const phoneCellEditorRegistration: GridCellEditorRegistration = {
  typeId: 'phone',
  align: 'left',
  numeric: false,
  inputMode: 'text',
  editable: true,
  supportsMultiline: false,
  interactionMode: 'inline-text',
  displayKind: 'phone',
  allowDirectType: true,
  formatDisplay: (value, context) => context?.presentationText ?? textOf(value),
  toDraft: textOf,
  parseDraft(draft) {
    const phone = normalizePhone(draft);
    return { ok: true, value: phone === '' ? null : phone };
  },
};

export const emailCellEditorRegistration: GridCellEditorRegistration = {
  typeId: 'email',
  align: 'left',
  numeric: false,
  inputMode: 'text',
  editable: true,
  supportsMultiline: false,
  interactionMode: 'inline-text',
  displayKind: 'email',
  allowDirectType: true,
  formatDisplay: (value, context) => context?.presentationText ?? textOf(value),
  toDraft: textOf,
  parseDraft(draft) {
    const email = draft.trim();
    if (email === '') return { ok: true, value: null };
    return isEmailText(email)
      ? { ok: true, value: email }
      : { ok: false, message: 'base.grid.validation.invalidEmail' };
  },
};

export const ratingCellEditorRegistration: GridCellEditorRegistration = {
  typeId: 'rating',
  align: 'left',
  numeric: false,
  inputMode: 'decimal',
  editable: true,
  supportsMultiline: false,
  interactionMode: 'inline-text',
  displayKind: 'rating',
  allowDirectType: true,
  // 复制、导出给外部的文字与 Agent 一致写成 4/5；改型留下的非评分旧值原样显示。
  formatDisplay(value, context) {
    if (context?.presentationText !== undefined) return context.presentationText;
    if (typeof value !== 'number') return '';
    const settings = context?.column?.settings;
    return isRatingValue(value, settings) ? ratingAgentText(value, settings) : String(value);
  },
  toDraft: value => (typeof value === 'number' ? String(value) : ''),
  parseDraft(draft, context) {
    if (draft.trim() === '') return { ok: true, value: null };
    const value = parseRatingText(draft);
    return value !== undefined && isRatingValue(value, context?.column?.settings)
      ? { ok: true, value }
      : { ok: false, message: 'base.grid.validation.invalidRating' };
  },
  /** 点星设分；再点一次当前的星就清空（空表示没评，和 0 分不同）。 */
  resolveClickValue(target, current) {
    const star = target.closest('[data-rating-star]')?.getAttribute('data-rating-star');
    if (!star) return undefined;
    const clicked = Number(star);
    return current === clicked ? null : clicked;
  },
};

export const autonumberCellEditorRegistration: GridCellEditorRegistration = {
  typeId: 'autonumber',
  align: 'right',
  numeric: true,
  inputMode: 'decimal',
  // 号码只由系统在新增记录时分配，格子不能编辑、粘贴或清空。
  editable: false,
  supportsMultiline: false,
  interactionMode: 'inline-text',
  displayKind: 'number',
  allowDirectType: false,
  formatDisplay: numberDisplay((value, column) => formatAutonumber(value, column?.settings)),
  toDraft: value => (typeof value === 'number' ? String(value) : ''),
  /** 只给筛选用：认 `HT-0012` 或 `12`，取末尾的号码。 */
  parseDraft(draft) {
    const match = /(\d+)\s*$/u.exec(draft);
    return match ? { ok: true, value: Number(match[1]) } : { ok: false, message: 'base.grid.invalidNumber' };
  },
};

export const colorCellEditorRegistration: GridCellEditorRegistration = {
  typeId: 'color',
  align: 'left',
  numeric: false,
  inputMode: 'text',
  editable: true,
  supportsMultiline: false,
  interactionMode: 'popover',
  displayKind: 'color',
  allowDirectType: true,
  formatDisplay: (value, context) => context?.presentationText ?? textOf(value),
  toDraft: textOf,
  parseDraft(draft) {
    if (draft.trim() === '') return { ok: true, value: null };
    const colors = parseColorList(draft);
    return colors && colors.length
      ? { ok: true, value: joinColors(colors) }
      : { ok: false, message: 'base.grid.validation.invalidColor' };
  },
};

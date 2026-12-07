import { parseSemanticCalendarDay, parseSemanticCheckbox, parseSemanticNumber } from '@app/schemas';
import type { SemanticRecordValue } from '@plugin/backend/semanticRecords';
import type {
  BaseColumnContext,
  BaseColumnTypeId,
} from '../../../../shared/definitions/columnTypes';
import { baseColumnTypes } from '../registry';
import { foldText, instantSchema } from './scalarColumns';

export interface ConversionColumn extends BaseColumnContext {
  readonly type: BaseColumnTypeId;
}
export type CellConversion =
  | {
      readonly kind: 'converted';
      readonly value: SemanticRecordValue | null;
      readonly loss: string | null;
    }
  | { readonly kind: 'cleared'; readonly value: null; readonly loss: string }
  | {
      readonly kind: 'unsupported' | 'invalid_source' | 'timezone_required';
      readonly message: string;
    };

const converted = (
  value: SemanticRecordValue | null,
  loss: string | null = null
): CellConversion => ({
  kind: 'converted',
  value,
  loss,
});
const cleared = (loss: string): CellConversion => ({ kind: 'cleared', value: null, loss });
const isChoice = (type: BaseColumnTypeId) =>
  type === 'select' || type === 'status' || type === 'multi_select';
function convertChoices(
  from: ConversionColumn,
  to: ConversionColumn,
  value: SemanticRecordValue,
  text: string
): CellConversion {
  let ids: string[];
  if (isChoice(from.type)) {
    // 同一选项改名仍是同一项；删除后同名的新 ID 不能接管旧值。
    if (typeof value === 'string') ids = [value];
    else if (typeof value === 'object' && !('kind' in value)) ids = [...value];
    else return cleared('原值不是选项 ID');
    const available = new Set(to.options.map(option => option.id));
    const removed = ids.filter(id => !available.has(id));
    if (removed.length) {
      const reason = `目标列没有原选项 ID：${removed.join('、')}`;
      const retained = ids.filter(id => available.has(id));
      if (to.type === 'multi_select' && retained.length) return converted(retained, reason);
      return cleared(reason);
    }
  } else {
    const names = to.type === 'multi_select' ? text.split(/[,，、;；]/u) : [text];
    ids = [];
    for (const name of names) {
      const options = to.options.filter(
        option => foldText(option.label.trim()) === foldText(name.trim())
      );
      if (options.length !== 1) return cleared(`无法唯一匹配选项“${name}”`);
      if (!ids.includes(options[0].id)) ids.push(options[0].id);
    }
  }
  if (to.type !== 'multi_select' && ids.length !== 1) return cleared('多个选项不能放入一个单选格');
  const result = to.type === 'multi_select' ? ids : ids[0];
  const changedText = baseColumnTypes[to.type].displayText(result, to) !== text;
  return converted(result, !isChoice(from.type) && changedText ? '原文字将按选项名称显示' : null);
}

/** 返回的 value 即预览确认后要交给记录端口的值。失败的原值不能被当作一次成功的清格。 */
export function convertBaseCell(
  from: ConversionColumn,
  to: ConversionColumn,
  input: unknown,
  offsetAtMidnight?: (day: string) => string
): CellConversion {
  const source = baseColumnTypes[from.type];
  if (!source.canConvertTo(to.type))
    return { kind: 'unsupported', message: `${from.type} 无法改成 ${to.type}` };
  const parsed = source.parse(input, from);
  if (!parsed.ok) return { kind: 'invalid_source', message: parsed.message };
  const value = parsed.value;
  if (value === null) return converted(null);
  if (from.type === to.type && !isChoice(to.type)) return converted(value);
  // 结构化值转文字时保留身份与完整时间表，与字段端口的预览、确认一致。
  if (to.type === 'text' && typeof value === 'object' && 'kind' in value)
    return converted(JSON.stringify(value), '转为文字后失去结构化字段的行为');
  const raw = source.displayText(value, from);
  if (isChoice(to.type)) return convertChoices(from, to, value, raw);
  const text = raw.trim();
  switch (to.type) {
    case 'text': {
      const parsedText = baseColumnTypes.text.parse(raw, to);
      if (!parsedText.ok) return cleared(parsedText.message);
      return converted(
        parsedText.value,
        typeof value === 'object' || isChoice(from.type)
          ? '仅保留显示文字，失去原有身份或结构'
          : null
      );
    }
    case 'number': {
      if (typeof value === 'boolean') return converted(Number(value));
      const n = parseSemanticNumber(text);
      if (n === undefined) return cleared('无法精确转换为数字');
      return converted(n, String(n) === raw ? null : '数字将失去原文字格式');
    }
    case 'checkbox': {
      const checked = parseSemanticCheckbox(text);
      if (checked === undefined) return cleared('无法判断是或否');
      return converted(
        checked,
        typeof value === 'string' && raw !== (checked ? '是' : '否') ? '原文字将显示为是或否' : null
      );
    }
    case 'url': {
      const url = baseColumnTypes.url.parse(text, to);
      return url.ok && url.value !== null
        ? converted(url.value, raw === url.value ? null : '网址文字已规范化')
        : cleared('无法解释为完整网址');
    }
    case 'date':
    case 'datetime': {
      const instant = instantSchema.safeParse(text);
      if (instant.success) {
        return to.type === 'date'
          ? converted(text.slice(0, 10), '时刻和时区将丢失')
          : converted(text, raw === text ? null : '首尾空白将丢失');
      }
      const day = parseSemanticCalendarDay(text);
      if (!day) return cleared('无法解释为日历日或带时区的时刻');
      if (to.type === 'date') return converted(day, raw === day ? null : '日期将失去原文字格式');
      // 在预览时取该日当地的偏移，不能用今天的偏移替代夏令时，也不隐式读取进程时区。
      const offset = offsetAtMidnight?.(day);
      if (!offset || !instantSchema.safeParse(`${day}T00:00:00${offset}`).success) {
        return { kind: 'timezone_required', message: `缺少 ${day} 当地零点的时区偏移` };
      }
      return converted(`${day}T00:00:00${offset}`, '仅有日期，将补当地零点和时区');
    }
    default:
      return { kind: 'unsupported', message: `无法构造 ${to.type} 的结构化身份` };
  }
}

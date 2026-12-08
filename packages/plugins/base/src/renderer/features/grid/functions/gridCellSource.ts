import { formatHistoryTime, type JsonValue } from '@app/schemas';
import type { SemanticRecordCellSource } from '@plugin/backend/semanticRecords';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  type GridTranslateFn,
} from '../definitions/gridMessages';

/**
 * 判断单元格是否具有非空展示值：空值（含空串、空数组、空关联/空图片/空周期/空参与者）不显示 Agent 来源小点。
 */
export function hasNonEmptyCellValue(value: JsonValue | undefined): boolean {
  if (value === null || value === undefined) return false;
  if (typeof value === 'string') return value.trim().length > 0;
  if (typeof value === 'number' || typeof value === 'boolean') return true;
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === 'object') {
    const record = value as Readonly<Record<string, JsonValue | undefined>>;
    if (record.kind === 'relation') {
      return Array.isArray(record.targets) && record.targets.length > 0;
    }
    if (record.kind === 'assets') {
      return Array.isArray(record.assetIds) && record.assetIds.length > 0;
    }
    if (record.kind === 'schedule') {
      return Boolean(record.start || record.end || record.rule);
    }
    if (record.kind === 'actor') {
      return Boolean(record.id || record.actorId || record.label || record.name);
    }
    return Object.keys(record).length > 0;
  }
  return false;
}

/**
 * 网格单元格内“Agent 写入”来源小点的悬停提示文案：
 * 仅对 `kind === 'run'` 生效；有宿主写入时间时拼接相对时间，否则仅显示“Agent 写入”。
 */
export function formatAgentCellSourceTooltip(
  source: SemanticRecordCellSource | null | undefined,
  translate: GridTranslateFn = defaultGridMessageTranslate,
  options?: { readonly now?: Date; readonly locale?: string }
): string | null {
  if (!source || source.kind !== 'run') return null;
  if (typeof source.writtenAt === 'number' && Number.isFinite(source.writtenAt)) {
    const locale =
      options?.locale ??
      (typeof document !== 'undefined' && document.documentElement.lang
        ? document.documentElement.lang
        : 'zh-CN');
    const time = formatHistoryTime(source.writtenAt, {
      locale,
      ...(options?.now ? { now: options.now } : {}),
    });
    if (time) {
      return formatGridMessage(translate, 'base.grid.source.agentWrittenAt', { time });
    }
  }
  return formatGridMessage(translate, 'base.grid.source.agentWritten');
}

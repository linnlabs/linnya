import { formatHistoryTime } from '@app/schemas';
import type { SemanticRecordCellSource } from '@plugin/backend/semanticRecords';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  type GridTranslateFn,
} from '../definitions/gridMessages';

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

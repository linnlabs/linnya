import { formatHistoryTime } from '@app/schemas';
import type { SemanticRecordCellSource } from '@plugin/backend/semanticRecords';
import {
  defaultGridMessageTranslate,
  formatGridMessage,
  type GridTranslateFn,
} from '../definitions/gridMessages';

export interface GridCellSourceSummary {
  readonly kind: SemanticRecordCellSource['kind'];
  readonly shortLabel: string;
  readonly detailText: string;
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

/**
 * 将记录合同交付的每格来源（`user`、`run`、`generation`）格式化为悬停徽标与提示文案。
 * 无来源数据（`null` / `undefined`）返回 `null`，网格不渲染也不常驻占位。
 */
export function formatCellSourceSummary(
  source: SemanticRecordCellSource | null | undefined,
  translate: GridTranslateFn = defaultGridMessageTranslate
): GridCellSourceSummary | null {
  if (!source) return null;
  if (source.kind === 'user') {
    return {
      kind: 'user',
      shortLabel: formatGridMessage(translate, 'base.grid.source.userShort'),
      detailText: formatGridMessage(translate, 'base.grid.source.userDetail'),
    };
  }
  if (source.kind === 'run') {
    return {
      kind: 'run',
      shortLabel: formatGridMessage(translate, 'base.grid.source.runShort'),
      detailText: formatGridMessage(translate, 'base.grid.source.runDetail', {
        runId: source.runId,
      }),
    };
  }
  return {
    kind: 'generation',
    shortLabel: formatGridMessage(translate, 'base.grid.source.generationShort'),
    detailText: formatGridMessage(translate, 'base.grid.source.generationDetail', {
      modelId: source.modelId,
      batchId: source.batchId,
    }),
  };
}

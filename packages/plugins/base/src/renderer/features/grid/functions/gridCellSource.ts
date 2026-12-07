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

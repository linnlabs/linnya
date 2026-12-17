import { recordTitleColumn } from '../../../shared/features/baseDocument/recordTitle';
import type { BaseGridColumn } from '../../features/grid';

export function configurableCardFields(
  columns: readonly BaseGridColumn[],
  excludedId?: string | null,
  titleColumnId?: string | null
) {
  const resolvedTitleId =
    titleColumnId === undefined ? recordTitleColumn(columns)?.id : titleColumnId;
  return columns.filter(col => col.id !== resolvedTitleId && col.id !== excludedId);
}

/** 未配置正文时显示前三个候选；显式空列表、顺序和去重都按同一张卡片合同处理。 */
export function resolveCardFields(
  columns: readonly BaseGridColumn[],
  excludedId: string | null,
  requested?: readonly string[],
  titleColumnId?: string | null
): readonly BaseGridColumn[] {
  const eligible = configurableCardFields(columns, excludedId, titleColumnId);
  if (requested === undefined) return eligible.slice(0, 3);
  const byId = new Map(eligible.map(column => [column.id, column]));
  return Array.from(new Set(requested)).flatMap(id => byId.get(id) ?? []);
}

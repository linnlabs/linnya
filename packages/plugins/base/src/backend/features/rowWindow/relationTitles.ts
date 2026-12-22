import type { DocumentTypeBackendReadDatabase } from '@plugin/backend/documentTypeBackendHook';
import { readWorkspaceDocumentIdentity } from '@plugin/backend/workspaceDocumentProjection';
import type {
  SemanticRecordPort,
  SemanticRecordRelationTarget,
  SemanticRecord,
} from '@plugin/backend/semanticRecords';
import { readBaseContent } from '../baseDocument/content';
import { documentLayout, type BaseColumn } from '../../../shared/features/baseDocument/layout';
import { recordTextColumn } from '../../../shared/features/baseDocument/recordTitle';

export function titleField(columns: readonly BaseColumn[]) {
  return recordTextColumn(columns)?.columnId;
}
export function recordTitle(row: SemanticRecord, field: string | undefined) {
  const value = field && row.values[field];
  return typeof value === 'string' && value.trim() ? value : undefined;
}
/** 记录没有标题时，格子、选择器、改动记录、任务列表和回执都这样称呼，不拿 ID 充当名称。 */
export const untitledRecordName = '未命名记录';

/**
 * 关联目标的显示名。已移入回收站的目标仍读得到，保留删除前的名称，由调用方附上状态说明；
 * 本项目看不到的和已彻底删除的目标读不到名称，只给身份。缓存限于一次投影，改名后的下次读取立即生效。
 */
export function relationTitles(
  db: DocumentTypeBackendReadDatabase,
  records: SemanticRecordPort,
  options: {
    readonly onRecordContainer?: (containerId: string) => void;
    /** 需要按文字找回同一条记录的出口（CSV）改用身份，避免与真叫“未命名记录”的行混淆。 */
    readonly untitled?: (identity: string) => string;
  } = {}
) {
  const titles = new Map<string, string>();
  const fields = new Map<string, string | undefined>();
  return ({ target, state }: SemanticRecordRelationTarget) => {
    const identity = `${target.kind === 'record' ? '记录' : '文档'} ${target.id}`;
    if (state === 'hidden' || state === 'dangling') return identity;
    const key = `${target.kind}:${target.id}`;
    const cached = titles.get(key);
    if (cached !== undefined) return cached;
    let label: string | undefined;
    if (target.kind === 'document') label = readWorkspaceDocumentIdentity(db, target.id)?.name;
    else {
      const row = records.read(target.id);
      if (row) {
        if (!fields.has(row.containerId)) {
          const doc = readWorkspaceDocumentIdentity(db, row.containerId);
          if (doc?.nodeType === 'base') options.onRecordContainer?.(row.containerId);
          fields.set(
            row.containerId,
            doc?.nodeType === 'base'
              ? titleField(documentLayout(readBaseContent(db, row.containerId)).columns)
              : undefined
          );
        }
        label =
          recordTitle(row, fields.get(row.containerId)) ??
          options.untitled?.(identity) ??
          untitledRecordName;
      }
    }
    const text = label ?? identity;
    titles.set(key, text);
    return text;
  };
}

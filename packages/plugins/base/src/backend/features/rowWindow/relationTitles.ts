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
/** 只对宿主判为可见的活动目标展开标题。缓存限于一次投影，改名或回收后的下次读取立即生效。 */
export function relationTitles(
  db: DocumentTypeBackendReadDatabase,
  records: SemanticRecordPort,
  onRecordContainer?: (containerId: string) => void
) {
  const titles = new Map<string, string>();
  const fields = new Map<string, string | undefined>();
  return ({ target, state }: SemanticRecordRelationTarget) => {
    const fallback = `${target.kind === 'record' ? '记录' : '文档'} ${target.id}`;
    if (state !== 'active') return fallback;
    const key = `${target.kind}:${target.id}`;
    const cached = titles.get(key);
    if (cached !== undefined) return cached;
    let label: string | undefined;
    if (target.kind === 'document') label = readWorkspaceDocumentIdentity(db, target.id)?.name;
    else {
      const row = records.read(target.id);
      if (row && !row.inTrash) {
        if (!fields.has(row.containerId)) {
          const doc = readWorkspaceDocumentIdentity(db, row.containerId);
          if (doc?.nodeType === 'base') onRecordContainer?.(row.containerId);
          fields.set(
            row.containerId,
            doc?.nodeType === 'base'
              ? titleField(documentLayout(readBaseContent(db, row.containerId)).columns)
              : undefined
          );
        }
        label = recordTitle(row, fields.get(row.containerId));
      }
    }
    const text = label ?? fallback;
    titles.set(key, text);
    return text;
  };
}

import { createDocumentImageAssetRuntime } from '@plugin/backend/documentImageAsset';
import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
import type { SemanticRecordPort } from '@plugin/backend/semanticRecords';
import { readLayout } from '../baseDocument/content';
import { relationTables } from '../rowWindow/relationCandidates';
import { recordTitle, titleField } from '../rowWindow/relationTitles';
import { scanRecords } from '../rowWindow/scanRecords';

export async function adoptTableImage(
  db: PluginSqliteDatabasePort,
  table: string,
  base64: string,
  fileName?: string
) {
  const image = await createDocumentImageAssetRuntime(db).adoptImageBytes({
    documentId: table,
    bytes: Buffer.from(base64, 'base64'),
    fileName,
    usageHint: 'base-cell-image',
  });
  return image.assetId;
}

/** 项目合同只公开表中可读的记录，不能跨过归属检查直接枚举资产库。 */
export function listTableImages(
  db: PluginSqliteDatabasePort,
  project: string,
  records: SemanticRecordPort,
  query: string
) {
  const found = new Map<string, string>();
  const needle = query.trim().toLocaleLowerCase();
  for (const table of relationTables(db, project)) {
    const { columns } = readLayout(db, table.id);
    const images = columns.filter(c => c.type === 'image');
    if (!images.length) continue;
    const title = titleField(columns);
    const fields = images.map(c => c.columnId);
    if (title) fields.push(title);
    for (const row of scanRecords(
      records,
      { containerId: table.id, sort: { kind: 'manual' } },
      fields
    )) {
      for (const field of images) {
        const value = row.values[field.columnId];
        if (typeof value !== 'object' || !('kind' in value) || value.kind !== 'assets') continue;
        for (const [index, id] of value.assetIds.entries()) {
          const label = [table.name, recordTitle(row, title), field.label, String(index + 1)]
            .filter(Boolean)
            .join(' · ');
          if (!found.has(id) && `${label} ${id}`.toLocaleLowerCase().includes(needle))
            found.set(id, label);
        }
      }
    }
  }
  return Array.from(found, ([assetId, label]) => ({ assetId, label }));
}

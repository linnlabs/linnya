import { createDocumentImageAssetRuntime } from '@plugin/backend/documentImageAsset';
import type { PluginSqliteDatabasePort } from '@plugin/backend/toolRuntime';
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

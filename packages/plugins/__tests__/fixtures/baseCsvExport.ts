import { openCsvExport } from '../../base/src/backend/features/csv/exportView';

/** 测试夹具只收集小样本，生产的两个文件出口都直接消费分页字节。 */
export async function exportCsv(...args: Parameters<typeof openCsvExport>) {
  const csv = openCsvExport(...args);
  const chunks: Uint8Array[] = [];
  for await (const chunk of csv.chunks) chunks.push(chunk);
  return {
    text: Buffer.concat(chunks).toString('utf8'),
    count: csv.count,
    unresolvedAssetIds: csv.unresolvedAssetIds,
  };
}

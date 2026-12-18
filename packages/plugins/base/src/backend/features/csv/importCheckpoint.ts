import { createHash } from 'node:crypto';
import { z } from 'zod';
import { skippedRow, syncReceipt } from '../../../shared/features/csv/messages';
import { strandedTasksSchema } from '../../../shared/features/tasks/messages';
import type { BaseColumn } from '../baseDocument/layout';
import type { csvDecoder } from './recordValues';

const idList = z.array(z.string().nullable());
export const importMapping = z.union([
  idList.transform(ids => ({ ids, skipped: [], relationDigests: undefined })),
  syncReceipt.extend({
    ids: idList,
    skipped: z.array(skippedRow),
    strandedTasks: strandedTasksSchema.optional(),
    createdCount: z.int().optional(),
    updatedCount: z.int().optional(),
    relationDigests: z.array(z.tuple([z.int(), z.string()])).optional(),
  }),
]);

/**
 * 文件、列映射和跳过行已由断点固定。每列按原文件顺序核对不同标题解析出的身份，
 * 包括文档与多目标关联。复用本次解码器的标题索引，不把标题或逐行数据写入断点。
 */
export function csvRelationDigests(
  columns: readonly (BaseColumn | null)[],
  rows: readonly string[][],
  skipped: ReadonlySet<number>,
  decode: ReturnType<typeof csvDecoder>
): [number, string][] {
  const digests: [number, string][] = [];
  for (const [index, column] of columns.entries()) {
    if (column?.type !== 'relation') continue;
    const labels = new Set<string>();
    const hash = createHash('sha256');
    for (const [i, row] of rows.entries()) {
      const raw = row[index];
      if (!raw || skipped.has(i + 2) || labels.has(raw)) continue;
      labels.add(raw);
      hash.update(JSON.stringify(decode(column, raw)));
    }
    if (labels.size) digests.push([index, hash.digest('hex')]);
  }
  return digests;
}

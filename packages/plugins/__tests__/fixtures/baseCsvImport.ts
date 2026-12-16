import { z } from 'zod';

// 界面导入和已完成的重放都可以没有清单。只有验证新建行的场景才要求回执携带行号与 ID。
export const createdRowsReceipt = z.object({
  ok: z.literal(true),
  created: z.array(z.object({ row: z.number().int(), id: z.string().min(1) })),
});

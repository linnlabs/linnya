import { isAbsolute } from 'node:path';
import { z } from 'zod';
import { readFontEntries } from '../../../../features/font-resolution/orchestration/readFontEntries';
import { serializeCacheFile } from '../../../../features/font-resolution/functions/fontCatalogCache';

const filesSchema = z.array(z.strictObject({
  filePath: z.string().refine(isAbsolute),
  size: z.number().int().nonnegative(),
  mtimeMs: z.number(),
}));

// 一次性进程不写文件。父进程失联时直接释放解码内存，不继续扫描或发布结果。
process.once('disconnect', () => process.exit(1));
process.once('message', async (message: unknown) => {
  const entries = await readFontEntries(filesSchema.parse(message));
  if (!process.send) throw new Error('字体扫描缺少父进程通道');
  process.send(serializeCacheFile(entries), (error: Error | null) => process.exit(error ? 1 : 0));
});

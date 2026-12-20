/// <reference lib="es2024.arraybuffer" />
import { MAX_FONT_FILE_SIZE, type FontFileIdentity } from '../definitions/coldFontScan.js';
import type { FontMetadata } from '../definitions/types.js';
import { createCoveragePool, type FontCatalogCacheEntry } from '../functions/fontCatalogCache.js';

/** 冷扫和本地增量共用同一个串行解析循环；只有未命中的文件才借用缓冲区。 */
export async function readFontEntries(
  files: readonly FontFileIdentity[],
  options: {
    readonly hits?: ReadonlyMap<string, FontCatalogCacheEntry>;
    readonly signal?: AbortSignal;
    readonly parse?: (path: string) => readonly FontMetadata[] | Promise<readonly FontMetadata[]>;
  } = {},
): Promise<FontCatalogCacheEntry[]> {
  let maxSize = 0;
  for (const file of files) {
    if (file.size <= MAX_FONT_FILE_SIZE && !options.hits?.has(file.filePath)) {
      maxSize = Math.max(maxSize, file.size);
    }
  }
  const storage = maxSize && !options.parse ? new ArrayBuffer(0, { maxByteLength: maxSize }) : undefined;
  // 删除字体后可能只需重写缓存。首次真正缺少字面时才由当前进程加载解析器。
  const parse = options.parse ?? (async (path: string) => {
    const { readFontFileMetadata } = await import('../functions/parseFontMetadata.js');
    return readFontFileMetadata(path, storage);
  });
  const shareCoverage = createCoveragePool();
  const entries: FontCatalogCacheEntry[] = [];
  try {
    for (const file of files) {
      options.signal?.throwIfAborted();
      const fonts = options.hits?.get(file.filePath)?.fonts ?? await parse(file.filePath);
      // 增量扫描的新字面与命中的旧字面也要按内容合并。
      entries.push({ ...file, fonts: fonts.map(shareCoverage) });
    }
    return entries;
  } finally {
    storage?.resize(0);
  }
}

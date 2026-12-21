// 冷扫准入和增量解析共用 Node 单个文件读取上限，判断大小无需加载解码器。
export const MAX_FONT_FILE_SIZE = 0x7FFF_FFFF;

export interface FontFileIdentity {
  readonly filePath: string;
  readonly size: number;
  readonly mtimeMs: number;
}

/** 返回完整的目录缓存文本。调用方负责校验和发布，取消完成后不再持有子进程。 */
export type ColdFontScan = (
  files: readonly FontFileIdentity[],
  signal: AbortSignal,
) => Promise<string>;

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

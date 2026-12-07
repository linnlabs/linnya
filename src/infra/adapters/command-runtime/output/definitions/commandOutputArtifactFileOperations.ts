/**
 * 原始命令输出与 Workspace SQLite（`WAL + synchronous = NORMAL`）保持同一持久性口径：
 * 通过独立文件写入、`close()` 后再原子 `rename` 发布 `manifest.json` 保障进程崩溃一致，
 * 不在每条命令收尾时触发逐文件硬件刷盘屏障（macOS `F_FULLFSYNC`）。
 */
export interface CommandOutputArtifactWritableFile {
  write(
    bytes: Uint8Array,
    offset: number,
    length: number,
    position: number,
  ): Promise<{ readonly bytesWritten: number }>;
  close(): Promise<void>;
}

export interface CommandOutputArtifactReadableFile {
  read(
    buffer: Uint8Array,
    offset: number,
    length: number,
    position: number,
  ): Promise<{ readonly bytesRead: number }>;
  close(): Promise<void>;
}

export interface CommandOutputArtifactFileStat {
  readonly size: number;
  readonly isFile: boolean;
  readonly isSymbolicLink: boolean;
}

/**
 * 该窄接口用于对真实文件边界做故障注入，不是第二套存储抽象。
 * 生产实现仍只使用 Node 文件系统；测试可以稳定复现磁盘中途失败，而不依赖破坏宿主磁盘。
 */
export interface CommandOutputArtifactFileOperations {
  ensureDirectory(directoryPath: string): Promise<void>;
  createDirectory(directoryPath: string): Promise<void>;
  openExclusive(filePath: string): Promise<CommandOutputArtifactWritableFile>;
  rename(sourcePath: string, destinationPath: string): Promise<void>;
  removeFile(filePath: string): Promise<void>;
  removeDirectory(directoryPath: string): Promise<void>;
  /** 可选：直写封存时用 lstat 校验目标文件形状与落盘字节数。 */
  lstatFile?(filePath: string): Promise<CommandOutputArtifactFileStat>;
  /** 可选：直写封存时以只读方式顺序读取溢写尾部或失联前缀。 */
  openReadOnly?(filePath: string): Promise<CommandOutputArtifactReadableFile>;
  /** 可选：失联或兼容未实现直写的 runner 桩时，向宿主已创建的流文件补写 inline 字节。 */
  openExistingForWrite?(filePath: string): Promise<CommandOutputArtifactWritableFile>;
}

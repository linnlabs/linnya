import type {
  CommandOutputArtifactAppendResult,
  CommandOutputArtifactChunk,
  CommandOutputArtifactDirectPipeProgressNotification,
  CommandOutputArtifactDirectPipeWriteTargets,
  CommandOutputArtifactDiscardResult,
  CommandOutputArtifactFailure,
  CommandOutputArtifactFinalizationResult,
  CommandOutputArtifactFinalizeDirectPipeRequest,
  CommandOutputArtifactFinalizeRequest,
  CommandOutputArtifactOpenRequest,
  CommandOutputArtifactOwner,
  CommandExecutionMode,
  PipeCommandOutputArtifactChunk,
} from '../definitions/commandOutputArtifact';

/**
 * 一个 writer 只属于一条 command execution。首次持续性写入失败后，它必须停止文件 I/O，
 * 但调用方仍会继续 drain 系统 pipe；失败不能被转换成命令退出或取消。
 */
export interface CommandOutputArtifactWriter {
  readonly owner: CommandOutputArtifactOwner;
  readonly mode: CommandExecutionMode;
  /** mode/channel 不匹配、重复或乱序 sequence 属于合同错误，必须在文件 I/O 前拒绝。 */
  /**
   * 同步完成合同校验与有界准入，不能等待磁盘。接纳只表示 writer 已取得 byte 所有权；
   * 是否完整落盘以 finalize manifest 为准，避免慢存储反向堵住系统 pipe。
   */
  append(chunk: CommandOutputArtifactChunk): CommandOutputArtifactAppendResult;
  /**
   * 可选直写能力（仅 pipe 模式）：关闭宿主预创建的流文件句柄并移交路径给 runner 直写，
   * 避免大输出经 IPC 双写。调用前不得已经观察到输出；不支持直写的实现可省略。
   */
  prepareDirectPipeWriteTargets?(): Promise<
    CommandOutputArtifactDirectPipeWriteTargets | undefined
  >;
  /**
   * 直写模式下的 inline 观察入口：只做 sequence 校验、增量 SHA-256 与有界失联兜底缓存，
   * 不向磁盘写入。与 `prepareDirectPipeWriteTargets()` 配对提供。
   */
  observeDirectPipeInlineChunk?(chunk: PipeCommandOutputArtifactChunk): void;
  /**
   * 可选实时尾随通知：某条流切入 `raw_spill_only` 且 runner 已把新字节落盘后，
   * 宿主在运行期即按背压顺读 `[alreadyProjected .. persistedBytes)` 更新 SHA-256 与实时观察窗口。
   */
  notifyDirectPipeProgress?(
    notification: CommandOutputArtifactDirectPipeProgressNotification,
  ): void;
  /**
   * 与 `prepareDirectPipeWriteTargets()` 配对使用的直写封存入口：
   * 校验盘面文件大小、小输出零二次读盘快路径、溢写尾部流式核验与回调，最后发布 manifest。
   */
  finalizeDirectPipeWrite?(
    request: CommandOutputArtifactFinalizeDirectPipeRequest,
  ): Promise<CommandOutputArtifactFinalizationResult>;
  /**
   * host 已打开 artifact、但业务进程确定尚未启动时，关闭本 writer 的文件并删除空目录。
   * 接收过任何合法输出后必须走 finalize，不能借此丢弃真实 byte。
   */
  discardBeforeSourceStart(): Promise<CommandOutputArtifactDiscardResult>;
  finalize(
    request: CommandOutputArtifactFinalizeRequest,
  ): Promise<CommandOutputArtifactFinalizationResult>;
}

export type CommandOutputArtifactOpenResult =
  | { readonly status: 'opened'; readonly writer: CommandOutputArtifactWriter }
  | { readonly status: 'unavailable'; readonly failure: CommandOutputArtifactFailure };

export interface CommandOutputArtifactPort {
  /** 预期的存储失败使用结果联合返回；合同/编程错误仍应明确抛出。 */
  open(request: CommandOutputArtifactOpenRequest): Promise<CommandOutputArtifactOpenResult>;
}

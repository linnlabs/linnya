/**
 * 打开文稿失败的原因。只有用户能据此动手的才单列，其余都是 unexpected：
 * 界面给一句简短说明，原文放进可复制的错误日志。
 */
export type PresentationReadFailureReason = 'view_version_mismatch' | 'unexpected';

export interface PresentationReadFailure {
  readonly reason: PresentationReadFailureReason;
  /** 原文，不随界面语言变化，只进错误日志。 */
  readonly detail: string;
}

/** 未归类异常统一用这个错误码，写账失败也在其中。 */
export const UNCLASSIFIED_FAILURE_CODE = 'generation_failed';

/** 未归类的异常只留类型名和稳定错误码供排查。message 可能带正文、路径或密钥，不能写日志。 */
export function describeUnexpectedError(error: unknown): string {
  if (!(error instanceof Error)) return typeof error;
  return 'code' in error && typeof error.code === 'string' ? `${error.name}:${error.code}` : error.name;
}

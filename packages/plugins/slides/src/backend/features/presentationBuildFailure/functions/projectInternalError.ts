/**
 * 失败的完整内部原因，只写进宿主日志，与公开 failure 的 `referenceId` 关联；不进入 summary 或 draft。
 */
export function projectInternalError(error: unknown): Readonly<Record<string, unknown>> {
  if (!(error instanceof Error)) {
    return { type: typeof error, value: String(error) };
  }
  const cause = Reflect.get(error, 'cause');
  return {
    name: error.name,
    message: error.message,
    ...(error.stack ? { stack: error.stack } : {}),
    ...(cause instanceof Error
      ? {
          cause: {
            name: cause.name,
            message: cause.message,
            ...(cause.stack ? { stack: cause.stack } : {}),
          },
        }
      : {}),
  };
}

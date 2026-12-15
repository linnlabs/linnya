export type PresentationExportWriteErrorKind = 'target_unwritable' | 'disk_full';

/** Host 落盘失败里可明确归因于目标位置权限/占用或磁盘空间不足的错误。 */
export class PresentationExportWriteError extends Error {
  readonly name = 'PresentationExportWriteError';
  readonly cause?: unknown;

  constructor(
    readonly kind: PresentationExportWriteErrorKind,
    message: string,
    options?: { readonly cause?: unknown },
  ) {
    super(message);
    if (options?.cause !== undefined) {
      this.cause = options.cause;
    }
  }
}

const DISK_FULL_ERRNO_CODES: ReadonlySet<string> = new Set([
  'ENOSPC',
  'EDQUOT',
]);

const TARGET_UNWRITABLE_ERRNO_CODES: ReadonlySet<string> = new Set([
  'EACCES',
  'EPERM',
  'EROFS',
  'ENOENT',
  'ENOTDIR',
  'EISDIR',
  'EBUSY',
  'ETXTBSY',
  'ENAMETOOLONG',
]);

// App Server 反向 RPC 只透传 Error.message，不再保留 Node ErrnoException.code，
// 因此同进程读 error.code，跨进程从标准 Node fs 错误码前缀提取。
const FILESYSTEM_ERRNO_PATTERN =
  /(?:^|:\s*)(ENOSPC|EDQUOT|EACCES|EPERM|EROFS|ENOENT|ENOTDIR|EISDIR|EBUSY|ETXTBSY|ENAMETOOLONG)(?::|\b)/;

function readFilesystemErrorCode(error: unknown): string | null {
  if (!(error instanceof Error)) return null;
  const code = Reflect.get(error, 'code');
  if (typeof code === 'string') return code;
  const matched = FILESYSTEM_ERRNO_PATTERN.exec(error.message);
  return matched?.[1] ?? null;
}

/**
 * 仅在 commitArtifact 阶段调用，把明确的文件系统落盘错误归类为可指导用户的写错误；
 * RPC 断开、token 失效或参数合同错误不归入此类，继续走通用导出失败。
 */
export function classifyExportArtifactCommitError(
  error: unknown,
): PresentationExportWriteError | null {
  if (error instanceof PresentationExportWriteError) return error;
  const code = readFilesystemErrorCode(error);
  if (!code) return null;
  const message = error instanceof Error ? error.message : String(error);
  if (DISK_FULL_ERRNO_CODES.has(code)) {
    return new PresentationExportWriteError('disk_full', message, { cause: error });
  }
  if (TARGET_UNWRITABLE_ERRNO_CODES.has(code)) {
    return new PresentationExportWriteError('target_unwritable', message, { cause: error });
  }
  return null;
}

import type { IconLibraryItemResult } from '@app/schemas/icon-library-requests';
import type { IconLibraryMessageResolver } from '../definitions/iconLibraryMessages';

export type IconLibraryFailure = Extract<IconLibraryItemResult, { readonly status: 'failed' }>;

export interface IconImportFileFailure {
  readonly fileName: string;
  readonly reason: string;
}

function formatPixelLimit(
  pixels: number,
  message: IconLibraryMessageResolver,
  isZhLocale: boolean,
): string {
  if (isZhLocale && pixels >= 10_000 && pixels % 10_000 === 0) {
    return message('iconLibrary.error.pixelLimitWan', { count: pixels / 10_000 });
  }
  if (!isZhLocale && pixels >= 1_000_000 && pixels % 1_000_000 === 0) {
    return message('iconLibrary.error.pixelLimitMillion', { count: pixels / 1_000_000 });
  }
  return message('iconLibrary.error.pixelLimitExact', { count: pixels });
}

/** 将后端图标库业务失败码转成明确的人类可读说明（包含上限数值）。 */
export function resolveIconLibraryFailureMessage(
  failure: IconLibraryFailure,
  options: {
    readonly message: IconLibraryMessageResolver;
    readonly formatBytes: (bytes: number) => string;
    readonly locale?: string;
  },
): string {
  const isZh = (options.locale ?? 'zh-CN').toLowerCase().startsWith('zh');
  switch (failure.code) {
    case 'unsupported_format':
      return options.message('iconLibrary.error.unsupportedFormat');
    case 'too_large':
      return options.message('iconLibrary.error.tooLarge', {
        limit: options.formatBytes(failure.limitBytes),
      });
    case 'too_many_pixels':
      return options.message('iconLibrary.error.tooManyPixels', {
        limit: formatPixelLimit(failure.limitPixels, options.message, isZh),
      });
    case 'unreadable':
      return options.message('iconLibrary.error.unreadable');
    case 'not_found':
      return options.message('iconLibrary.error.notFound');
  }
}

/** 多文件导入出现部分或全部失败时，逐文件列出文件名与具体失败原因。 */
export function formatIconImportFailureSummary(
  failures: readonly IconImportFileFailure[],
  message: IconLibraryMessageResolver,
): string {
  if (failures.length === 0) return '';
  if (failures.length === 1) {
    return message('iconLibrary.error.batchItem', {
      name: failures[0].fileName,
      reason: failures[0].reason,
    });
  }
  return failures
    .map(item => message('iconLibrary.error.batchItem', { name: item.fileName, reason: item.reason }))
    .join('\n');
}

import {
  resolveSlidesBackendFailureMessageByKey,
  type SlidesLocalizationTranslate,
} from '../../../shared/backendFailureMessages';
import type { PresentationExportFailure } from '../definitions/presentationExportFailure';
import type { PresentationExportMessageResolver } from '../definitions/presentationExportMessages';

export interface PresentationExportFailureDescription {
  /** 导出窗口里的说明。 */
  readonly text: string;
  /** 右下角通知；导出窗口仍开着，通知只点出结果，细节看窗口。 */
  readonly notice: string;
  /** 可复制的错误日志原文；保存屏障的说明本身就是给用户看的，没有日志。 */
  readonly log: string | null;
}

export function describePresentationExportFailure(
  failure: PresentationExportFailure,
  message: PresentationExportMessageResolver,
  translate: SlidesLocalizationTranslate,
): PresentationExportFailureDescription {
  if (failure.reason === 'save_blocked') {
    return {
      text: failure.explanation,
      notice: message('slides.export.notice.failed', { reason: failure.explanation }),
      log: null,
    };
  }
  if (failure.reason === 'backend_message') {
    const text = resolveSlidesBackendFailureMessageByKey(
      failure.messageKey,
      translate,
      failure.messageParams,
    );
    return {
      text,
      notice: message('slides.export.notice.failed', { reason: text }),
      log: failure.detail,
    };
  }
  return {
    text: message('slides.export.error.unexpected'),
    notice: message('slides.export.notice.failedUnexpected'),
    log: failure.detail,
  };
}

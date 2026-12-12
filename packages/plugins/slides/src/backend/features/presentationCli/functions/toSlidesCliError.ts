import {
  PresentationBuildFailureError,
  readPresentationBuildFailureCode,
  type PresentationBuildFailure,
  type PresentationBuildFailureCode,
} from '../../presentationBuildFailure';
import { PresentationNotFoundError, PresentationUnresolvedDraftError } from '../../../persistence/definitions/presentationRepository';
import { SlidesCliError, SlidesCliExitCode } from '../definitions/slidesCli';

/** App 和独立 CLI 对可恢复的查询结果使用相同的公开错误，不向调用方回显内部标识。 */
export function toSlidesCliError(error: unknown): SlidesCliError | undefined {
  if (error instanceof SlidesCliError) return error;
  if (error instanceof PresentationUnresolvedDraftError) {
    return unresolvedDraftCliError(error.operation, error.lastErrorKind);
  }
  if (error instanceof PresentationNotFoundError) {
    return new SlidesCliError('slides.cli.presentation_unavailable', SlidesCliExitCode.PRESENTATION_UNAVAILABLE,
      'Presentation could not be found.');
  }
  if (error instanceof PresentationBuildFailureError) {
    return presentationBuildFailedCliError(error.failure);
  }
}

/**
 * 命令要先把当前版本重建成 RenderModel；重建失败是有稳定 code 的业务结果（例如图片缺绑定），
 * 不是 CLI 自身故障。原样带出 build_failure_code、summary 与 nextAction，调用方据此处理；
 * summary 按构建失败合同不含路径与内部原因，referenceId 用来对上宿主日志。
 */
function presentationBuildFailedCliError(failure: PresentationBuildFailure): SlidesCliError {
  const reference = failure.referenceId ? `; reference_id=${failure.referenceId}` : '';
  return new SlidesCliError('slides.cli.presentation_build_failed', SlidesCliExitCode.PRESENTATION_UNAVAILABLE,
    `The current presentation version could not be rebuilt; build_failure_code=${failure.code}${reference}. ${failure.summary} ${failure.nextAction}`);
}

export function unresolvedDraftCliError(operation: string, lastErrorKind?: string | null): SlidesCliError {
  const code = normalizeDraftFailureCode(lastErrorKind ?? null);
  return new SlidesCliError('slides.cli.unresolved_draft', SlidesCliExitCode.PRESENTATION_UNAVAILABLE,
    `${operation} refused the old compiled checkpoint because this deck has an unresolved deck.js draft; build_failure_code=${code}. Use read_file to inspect the pending source, then edit_file or write_file according to that failure.`);
}

function normalizeDraftFailureCode(value: string | null): PresentationBuildFailureCode {
  const current = readPresentationBuildFailureCode(value);
  if (current) return current;
  switch (value) {
    case 'typecheck':
      return 'slides.codegen.typecheck';
    case 'sandbox':
      return 'slides.codegen.sandbox';
    case 'compose_parse':
      return 'slides.codegen.compose_contract';
    case 'assemble':
      return 'slides.materialization.pptx_failed';
    case 'count_mismatch':
      return 'slides.codegen.slide_count_mismatch';
    default:
      return 'slides.codegen.unknown';
  }
}

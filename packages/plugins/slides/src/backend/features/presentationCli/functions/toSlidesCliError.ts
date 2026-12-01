import { readPresentationBuildFailureCode, type PresentationBuildFailureCode } from '../../presentationBuildFailure';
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

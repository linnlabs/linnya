import { PresentationNotFoundError } from '../../../persistence/definitions/presentationRepository';
import { SlidesCliError, SlidesCliExitCode } from '../definitions/slidesCli';

/** App 和独立 CLI 对可恢复的查询结果使用相同的公开错误，不向调用方回显内部标识。 */
export function toSlidesCliError(error: unknown): SlidesCliError | undefined {
  if (error instanceof SlidesCliError) return error;
  if (error instanceof PresentationNotFoundError) {
    return new SlidesCliError('slides.cli.presentation_unavailable', SlidesCliExitCode.PRESENTATION_UNAVAILABLE,
      'Presentation could not be found.');
  }
}
